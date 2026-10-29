"""Concurrency, guarded imports, and restart recovery without live model calls."""
import copy
import importlib.util
import json
import os
import sys
import tempfile
import threading
import unittest
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS / "lib"))
import parcel_parallel_qualification as parallel
import parcel_source_stage as stage
import parcel_city_integration as integration

spec = importlib.util.spec_from_file_location("stage_fixtures", SCRIPTS / "tests/test_parcel_source_stage.py")
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)
Build = fixtures.FakeBuild


class Harness:
    def __init__(self, args):
        self.args = args
        self.root, self.state_dir = args.repo_root, args.state_dir
        self.state = {"cities": {}}
        self.stop_requested = False
        self.active_processes = {}
        self.qualification_runners = []
        self.validated_stages = set()
        self.models, self.codex_env = {"review": {"model": "fixture"}}, {}

    def _city_entry(self, city):
        return self.state["cities"].setdefault(str(city["cityCode"]), {"discoveryDecision": "candidate"})

    def _packet(self, city, cohort):
        return {"valid": True}

    def _reviewed_city_receipt(self, city, packet):
        return {"decision": "candidate"}

    def _receipt_path(self, task):
        return self.root / "receipt.json"

    def _model(self, role):
        return self.models[role]

    def _subscription_environment(self):
        return self.codex_env

    def _candidate_workspace_snapshot(self):
        return Build.worktree_snapshot(self.root)

    def save_state(self):
        self.state_dir.mkdir(parents=True, exist_ok=True)
        (self.state_dir / "state.json").write_text(json.dumps(self.state))

    def log(self, *args, **kwargs):
        pass

    def stop_children(self):
        pass


class ParallelTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name).resolve()
        self.root = self.base / "parent"
        self.root.mkdir()
        (self.root / "receipt.json").write_text("{}")
        self.runner = Harness(SimpleNamespace(repo_root=self.root, state_dir=self.root / "state"))
        self.city = {"cityCode": "42"}
        self.digest = stage._sha(b"{}")
        self.support = patch.object(stage, "_support", return_value=(None, Build))
        self.inputs = patch.object(stage, "_input_hashes", return_value={"fixture": "immutable"})
        self.support.start()
        self.inputs.start()
        self.browser = patch.object(parallel, "_rebuild_and_validate_browser_adapters")
        self.browser.start()
        self.discard = patch.object(parallel, "discard_workspace")
        self.discard_mock = self.discard.start()
        self.addCleanup(self.support.stop)
        self.addCleanup(self.inputs.stop)
        self.addCleanup(self.browser.stop)
        app = patch.object(parallel, "verify_in_app", return_value={"passed": True})
        app.start()
        self.addCleanup(app.stop)
        private_check = patch.object(integration, "check_integration", return_value={"passed": True})
        private_check.start()
        self.addCleanup(private_check.stop)
        turns = patch.object(integration, "MAX_IMPLEMENTATION_TURNS", 1)
        turns.start()
        self.addCleanup(turns.stop)
        self.addCleanup(self.discard.stop)
        self.addCleanup(self.temp.cleanup)

    def write(self, root, rel, content):
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)

    def prepare(self, root, state_dir, slot, city, receipt, packet):
        private = self.base / f"worker-{slot}"
        private.mkdir(exist_ok=True)
        # Only adapter code matters for these tests; the workspace helper has its own Git tests.
        for path in (root / "backend").rglob("*"):
            if path.is_file():
                self.write(private, str(path.relative_to(root)), path.read_text())
        return {"root": private, "stateDir": private / "state", "city": city,
                "receipt": receipt, "packet": packet, "baseSnapshot": Build.worktree_snapshot(private),
                "runId": f"run-{slot}", "slot": slot, "metadataPath": state_dir / f"slot-{slot}.json"}

    def result(self, child, city):
        attempt = child.state_dir / "qualification/cities" / str(city["cityCode"]) / child.qualification_attempt_name
        attempt.mkdir(parents=True, exist_ok=True)
        (attempt / "native.bin").write_bytes(b"unaltered-native-geometry")
        result = {"status": "adapter-ready", "summary": "fixture passed", "artifactRoot": str(attempt),
                  "evidenceFiles": [f"{attempt.name}/native.bin"], "changedFiles": [],
                  "inputHashes": {"fixture": "immutable"}, "inputHashesAfter": {"fixture": "immutable"},
                  "artifactHashes": stage._artifact_hashes(child.root, attempt)}
        (attempt / "result.json").write_text(json.dumps(result))
        return result

    def isolated(self, changes=None, *, scoped=False):
        self.write(self.root, "backend/parcels/adapter.js", "base")
        self.write(self.root, "backend/parcels/other.js", "unchanged")
        if scoped:
            self.write(self.root, "backend/parcels/arcgis-source.js", "export const adapter = 'base';\n")
        ws = self.prepare(self.root, self.runner.state_dir, 1, self.city, {}, {})
        parent_attempt = self.runner.state_dir / "qualification/cities/42/attempt-03"
        parent_attempt.mkdir(parents=True)
        base_backend = stage._artifact_hashes(self.root, parent_attempt)["backendAdapters"]
        for rel, text in (changes or {}).items():
            self.write(ws["root"], rel, text)
        child = Harness(SimpleNamespace(repo_root=ws["root"], state_dir=ws["stateDir"]))
        child.qualification_attempt_name = parent_attempt.name
        document = {"result": self.result(child, self.city), "usage": {"call-1": {"recorded": True}}}
        if scoped:
            attempt = Path(document["result"]["artifactRoot"])
            (attempt / "candidate.json").write_text(json.dumps({"descriptor": {"adapter": "arcgis"}}))
            document["result"]["artifactHashes"] = stage._artifact_hashes(child.root, attempt)
            (attempt / "result.json").write_text(json.dumps(document["result"]))
        isolation = {"workspace": stage._jsonable(ws), "runId": "run-1", "parentAttempt": str(parent_attempt),
                     "resultPath": str(self.runner.state_dir / "worker-result.json"), "baseBackendAdapters": base_backend}
        self.runner._city_entry(self.city)["qualification"] = {"status": "ready-isolated", "isolation": isolation,
                                                               "receiptSha256": self.digest}
        return ws, isolation, document

    def test_two_workers_overlap_and_admission_is_serial(self):
        barrier = threading.Barrier(2)
        active = set()
        lock = threading.Lock()
        admissions = []
        coordinator = threading.get_ident()
        def qualify(child, city, receipt, packet):
            with lock:
                active.add(str(city["cityCode"]))
            barrier.wait(timeout=5)
            self.assertNotEqual(child.root, self.root)
            result = self.result(child, city)
            barrier.wait(timeout=5)
            with lock:
                active.remove(str(city["cityCode"]))
            return result
        def admit(parent, city, receipt, result):
            self.assertFalse(active)
            self.assertEqual(threading.get_ident(), coordinator)
            admissions.append(city["cityCode"])
            return {"status": "integrated", "summary": "fixture admitted"}
        with patch.object(parallel, "prepare_workspace", side_effect=self.prepare), \
                patch.object(parallel, "finish_workspace"), patch.object(stage, "run_candidate", side_effect=qualify), \
                patch.object(parallel, "admit_candidate", side_effect=admit):
            self.assertTrue(parallel.advance_candidates(self.runner, [self.city, {"cityCode": "43"}], self.root))
        self.assertEqual(admissions, ["42", "43"])
        self.assertEqual(self.runner.state["qualificationWorkers"], [])
        self.assertTrue(all(e["qualification"]["status"] == "integrated" for e in self.runner.state["cities"].values()))

    def test_bad_second_workspace_does_not_cancel_healthy_first_city(self):
        def prepare(root, state_dir, slot, city, receipt, packet):
            if slot == 2:
                raise RuntimeError("qualification worktree path exists without owned metadata")
            return self.prepare(root, state_dir, slot, city, receipt, packet)
        def qualify(child, city, receipt, packet):
            return self.result(child, city)
        with patch.object(parallel, "prepare_workspace", side_effect=prepare), \
                patch.object(parallel, "finish_workspace"), \
                patch.object(stage, "run_candidate", side_effect=qualify), \
                patch.object(parallel, "admit_candidate", return_value={"status": "integrated"}):
            self.assertTrue(parallel.advance_candidates(self.runner, [self.city, {"cityCode": "43"}], self.root))
        self.assertEqual(self.runner._city_entry(self.city)["qualification"]["status"], "integrated")
        failed = self.runner._city_entry({"cityCode": "43"})["qualification"]
        self.assertEqual(failed["status"], "failed")
        self.assertIn("without owned metadata", failed["summary"])
        self.assertNotIn("adapterStageBlocked", self.runner.state)

    def test_missing_city_inputs_defer_only_that_city_and_healthy_city_integrates(self):
        def inputs(root, city, receipt, packet):
            if city["cityCode"] == "42":
                raise FileNotFoundError("missing city sample")
            return {"fixture": "immutable"}

        with patch.object(stage, "_input_hashes", side_effect=inputs), \
                patch.object(parallel, "prepare_workspace", side_effect=self.prepare) as prepare, \
                patch.object(parallel, "finish_workspace"), \
                patch.object(stage, "run_candidate", side_effect=lambda child, city, *args: self.result(child, city)), \
                patch.object(parallel, "admit_candidate", return_value={"status": "integrated"}):
            self.assertTrue(parallel.advance_candidates(self.runner, [self.city, {"cityCode": "43"}], self.root))
        self.assertEqual(prepare.call_count, 1)
        self.assertEqual(prepare.call_args.args[3]["cityCode"], "43")
        deferred = self.runner._city_entry(self.city)["qualification"]
        self.assertEqual(deferred["status"], "pending-inputs")
        self.assertIn("missing city sample", deferred["summary"])
        self.assertEqual(self.runner.state["cities"]["43"]["qualification"]["status"], "integrated")
        self.assertNotIn("adapterStageBlocked", self.runner.state)
        self.assertNotIn("pipelineFailures", self.runner._city_entry(self.city))

    def test_import_keeps_artifact_names_and_bytes_and_revalidates(self):
        ws, isolation, document = self.isolated()
        result = parallel._import_result(self.runner, self.city, {}, {}, isolation, document)
        self.assertEqual(result["status"], "adapter-ready")
        self.assertEqual(result["evidenceFiles"], ["attempt-03/native.bin"])
        self.assertEqual((Path(result["artifactRoot"]) / "native.bin").read_bytes(), b"unaltered-native-geometry")
        self.assertTrue(stage.revalidate_stage(self.runner, self.city, {}, {}, result)[0])

    def test_adapter_changed_by_another_city_requeues_without_overwrite(self):
        ws, isolation, document = self.isolated({"backend/parcels/adapter.js": "worker", "backend/test/source.test.cjs": "test"})
        self.write(self.root, "backend/parcels/other.js", "another admitted city")
        result = parallel._import_result(self.runner, self.city, {}, {}, isolation, document)
        self.assertEqual(result["status"], "pending")
        self.assertEqual((self.root / "backend/parcels/adapter.js").read_text(), "base")
        self.assertTrue((Path(isolation["parentAttempt"]) / "native.bin").exists())

    def test_scoped_import_ignores_unrelated_adapter_change(self):
        ws, isolation, document = self.isolated(
            {"backend/parcels/arcgis-source.js": "export const adapter = 'worker';\n"}, scoped=True)
        self.write(self.root, "backend/parcels/other.js", "another admitted city")
        result = parallel._import_result(self.runner, self.city, {}, {}, isolation, document)
        self.assertEqual(result["status"], "adapter-ready")
        self.assertEqual((self.root / "backend/parcels/arcgis-source.js").read_text(),
                         "export const adapter = 'worker';\n")
        self.assertEqual((self.root / "backend/parcels/other.js").read_text(), "another admitted city")

    def test_test_file_conflict_is_not_silently_overwritten(self):
        ws, isolation, document = self.isolated({"backend/test/source.test.cjs": "worker"})
        self.write(self.root, "backend/test/source.test.cjs", "concurrent")
        result = parallel._import_result(self.runner, self.city, {}, {}, isolation, document)
        self.assertEqual(result["status"], "pending")
        self.assertEqual((self.root / "backend/test/source.test.cjs").read_text(), "concurrent")

    def test_interrupted_partial_import_finishes_from_exact_base_or_worker_bytes(self):
        changes = {"backend/parcels/adapter.js": "worker", "backend/parcels/other.js": "worker too",
                   "backend/test/source.test.cjs": "test"}
        ws, isolation, document = self.isolated(changes)
        self.write(self.root, "backend/parcels/adapter.js", "worker")
        self.runner._city_entry(self.city)["qualification"]["importStartedAt"] = "before crash"
        result = parallel._import_result(self.runner, self.city, {}, {}, isolation, document)
        self.assertEqual(result["status"], "adapter-ready")
        self.assertEqual((self.root / "backend/parcels/other.js").read_text(), "worker too")
        self.assertTrue(stage.revalidate_stage(self.runner, self.city, {}, {}, result)[0])

    def test_failed_isolated_worker_does_not_import_code_or_block_others(self):
        ws, isolation, document = self.isolated({"backend/parcels/adapter.js": "unfinished"})
        document["result"]["status"] = "failed"
        calls = []
        @contextmanager
        def shared_write():
            calls.append("entered")
            yield {}
        self.runner.args.shared_root = self.base / "shared"
        self.runner._shared_write = shared_write
        parallel._collect(self.runner, self.city, {}, {}, self.digest, isolation, document)
        self.assertEqual(calls, [])
        self.assertNotIn("adapterStageBlocked", self.runner.state)
        self.assertEqual((self.root / "backend/parcels/adapter.js").read_text(), "base")
        self.assertEqual(self.runner.state["usage"], document["usage"])

    def test_collect_holds_shared_write_only_for_import_and_admission(self):
        _ws, isolation, document = self.isolated()
        events = []
        @contextmanager
        def shared_write():
            events.append("enter")
            try:
                yield {"generation": "fixture"}
            finally:
                events.append("exit")
        self.runner.args.shared_root = self.base / "shared"
        self.runner._shared_write = shared_write
        original_import = parallel._import_result
        original_admit = parallel._admit
        def checked_import(*args):
            self.assertEqual(events, ["enter"])
            return original_import(*args)
        def checked_admit(*args):
            self.assertEqual(events, ["enter"])
            return original_admit(*args)
        with patch.object(parallel, "_import_result", side_effect=checked_import), \
                patch.object(parallel, "_admit", side_effect=checked_admit), \
                patch.object(parallel, "admit_candidate", return_value={"status": "integrated", "summary": "ok"}):
            parallel._collect(self.runner, self.city, {}, {}, self.digest, isolation, document)
        self.assertEqual(events, ["enter", "exit"])
        self.assertEqual(self.runner._city_entry(self.city)["qualification"]["status"], "integrated")

    def test_collect_discards_only_after_import_and_admission_and_drops_isolation(self):
        _ws, isolation, document = self.isolated()
        events = []
        original_import = parallel._import_result
        original_admit = parallel._admit

        def checked_import(*args):
            result = original_import(*args)
            events.append("import")
            return result

        def checked_admit(*args):
            original_admit(*args)
            events.append("admit")

        def checked_discard(workspace):
            events.append("discard")
            self.assertEqual(workspace["runId"], isolation["runId"])

        with patch.object(parallel, "_import_result", side_effect=checked_import), \
                patch.object(parallel, "_admit", side_effect=checked_admit), \
                patch.object(parallel, "admit_candidate",
                             return_value={"status": "integrated", "summary": "ok"}), \
                patch.object(parallel, "discard_workspace", side_effect=checked_discard):
            parallel._collect(self.runner, self.city, {}, {}, self.digest, isolation, document)
        self.assertEqual(events, ["import", "admit", "discard"])
        qualification = self.runner._city_entry(self.city)["qualification"]
        self.assertEqual(qualification["status"], "integrated")
        self.assertNotIn("isolation", qualification)

    def test_discard_failure_preserves_integration_and_keeps_recovery_reference(self):
        _ws, isolation, document = self.isolated()
        with patch.object(parallel, "admit_candidate",
                          return_value={"status": "integrated", "summary": "admitted"}), \
                patch.object(parallel, "discard_workspace",
                             side_effect=RuntimeError("unexpected ignored credential file")):
            parallel._collect(self.runner, self.city, {}, {}, self.digest, isolation, document)
        qualification = self.runner._city_entry(self.city)["qualification"]
        self.assertEqual(qualification["status"], "integrated")
        self.assertIn("unexpected ignored credential file", qualification["workspaceDiscardError"])
        self.assertEqual(qualification["isolation"]["runId"], isolation["runId"])

    def test_bad_city_packet_does_not_prevent_healthy_city_qualification(self):
        def packet(city, cohort):
            if city["cityCode"] == "42":
                raise ValueError("broken city packet")
            return {"valid": True}
        self.runner._packet = packet
        with patch.object(parallel, "prepare_workspace", side_effect=self.prepare), \
                patch.object(parallel, "finish_workspace"), \
                patch.object(stage, "run_candidate", side_effect=lambda child, city, *_: self.result(child, city)), \
                patch.object(parallel, "admit_candidate", return_value={"status": "integrated"}):
            parallel.advance_candidates(self.runner, [self.city, {"cityCode": "43"}], self.root)
        self.assertEqual(self.runner._city_entry(self.city)["qualification"]["status"], "failed")
        self.assertEqual(self.runner._city_entry({"cityCode": "43"})["qualification"]["status"], "integrated")

    def test_bad_first_collection_does_not_prevent_second_city_admission(self):
        original = parallel._collect
        def collect(runner, city, *args):
            if city["cityCode"] == "42":
                raise FileNotFoundError("missing artifact")
            return original(runner, city, *args)
        with patch.object(parallel, "prepare_workspace", side_effect=self.prepare), \
                patch.object(parallel, "finish_workspace"), \
                patch.object(parallel, "retain_workspace", return_value={"runId": "retained"}), \
                patch.object(parallel, "_collect", side_effect=collect), \
                patch.object(stage, "run_candidate", side_effect=lambda child, city, *_: self.result(child, city)), \
                patch.object(parallel, "admit_candidate", return_value={"status": "integrated"}):
            parallel.advance_candidates(self.runner, [self.city, {"cityCode": "43"}], self.root)
        self.assertEqual(self.runner._city_entry(self.city)["qualification"]["status"], "failed")
        self.assertEqual(self.runner._city_entry({"cityCode": "43"})["qualification"]["status"], "integrated")

    def test_finalization_error_is_written_and_other_city_still_integrates(self):
        def finish(workspace):
            if workspace["city"]["cityCode"] == "42":
                raise RuntimeError("snapshot drift")
        with patch.object(parallel, "prepare_workspace", side_effect=self.prepare), \
                patch.object(parallel, "finish_workspace", side_effect=finish), \
                patch.object(parallel, "retain_workspace", return_value={"runId": "retained"}), \
                patch.object(stage, "run_candidate", side_effect=lambda child, city, *_: self.result(child, city)), \
                patch.object(parallel, "admit_candidate", return_value={"status": "integrated"}):
            parallel.advance_candidates(self.runner, [self.city, {"cityCode": "43"}], self.root)
        failed = self.runner._city_entry(self.city)["qualification"]
        self.assertEqual(failed["status"], "failed")
        document = json.loads(Path(failed["isolation"]["resultPath"]).read_text())
        self.assertIn("snapshot drift", document["result"]["workspaceFinalizationError"])
        self.assertEqual(self.runner._city_entry({"cityCode": "43"})["qualification"]["status"], "integrated")

    def test_corrupt_saved_worker_result_fails_only_its_city(self):
        ws, isolation, _ = self.isolated()
        Path(isolation["resultPath"]).write_text("[")
        with patch.object(parallel, "retain_workspace", return_value={"runId": "retained"}):
            parallel._collect_saved(self.runner, self.city, {}, {}, self.digest, isolation)
        self.assertEqual(self.runner._city_entry(self.city)["qualification"]["status"], "failed")
        self.assertNotIn("adapterStageBlocked", self.runner.state)

    def test_stop_requested_keeps_finished_worker_for_recovery(self):
        _ws, isolation, document = self.isolated()
        self.runner.stop_requested = True
        parallel._collect(self.runner, self.city, {}, {}, self.digest, isolation, document)
        self.discard_mock.assert_not_called()
        qualification = self.runner._city_entry(self.city)["qualification"]
        self.assertEqual(qualification["status"], "adapter-ready")
        self.assertEqual(qualification["isolation"]["runId"], isolation["runId"])

    def test_post_admission_failure_uses_shared_rollback_without_permanent_block(self):
        _ws, isolation, document = self.isolated()
        managed = self.root / "frontend/data/source-catalog.json"
        managed.parent.mkdir(parents=True, exist_ok=True)
        managed.write_text("before\n")
        @contextmanager
        def shared_write():
            self.runner.shared_write_rolled_back = False
            before = managed.read_bytes()
            try:
                yield {"generation": "fixture"}
            except Exception:
                managed.write_bytes(before)
                self.runner.shared_write_rolled_back = True
                raise
        def admit_with_write(*_args):
            managed.write_text("partially admitted\n")
            return {"status": "integrated", "summary": "admitted before bundle check"}
        self.runner.args.shared_root = self.base / "shared"
        self.runner._shared_write = shared_write
        with patch.object(parallel, "admit_candidate", side_effect=admit_with_write), \
                patch.object(parallel, "_rebuild_and_validate_browser_adapters",
                             side_effect=RuntimeError("missing browser adapter family")):
            parallel._collect(self.runner, self.city, {}, {}, self.digest, isolation, document)
        qualification = self.runner._city_entry(self.city)["qualification"]
        self.assertEqual(qualification["status"], "integration-blocked")
        self.assertTrue(qualification["workspaceUnchangedAfterFailure"])
        self.assertNotIn("adapterStageBlocked", self.runner.state)
        self.assertEqual(managed.read_text(), "before\n")

    def test_parent_admission_failure_returns_to_worker_and_then_integrates(self):
        ws, isolation, document = self.isolated()
        feedback = []
        def repair(child, workspace, *, feedback: str, turns_used):
            self.assertIn("currency configuration", feedback)
            self.assertEqual(turns_used, 1)
            result = self.result(child, self.city)
            result["implementationTurns"] = 2
            return result
        with patch.object(integration, "MAX_IMPLEMENTATION_TURNS", 3), \
                patch.object(parallel, "run_city_task", side_effect=repair) as worker, \
                patch.object(parallel, "reopen_workspace"), patch.object(parallel, "finish_workspace"), \
                patch.object(parallel, "admit_candidate", side_effect=[
                    {"status": "failed", "summary": "missing currency configuration"},
                    {"status": "integrated", "summary": "repaired and admitted"}]) as admission:
            parallel._collect(self.runner, self.city, {}, {}, self.digest, isolation, document)
        self.assertEqual(worker.call_count, 1)
        self.assertEqual(admission.call_count, 2)
        self.assertEqual(self.runner._city_entry(self.city)["qualification"]["status"], "integrated")
        self.discard_mock.assert_called_once()

    def test_resume_rechecks_baseline_and_clears_only_a_verified_block(self):
        self.runner.args.shared_root = self.base / "shared"
        self.runner.state["adapterStageBlocked"] = {"reason": "Shared integration baseline failed: timeout"}
        with patch.object(parallel, "verify_baseline") as verify, \
                patch.object(self.runner, "_model") as model:
            self.assertTrue(parallel.recheck_shared_baseline(self.runner))
        verify.assert_called_once_with(self.runner.root, self.runner.args.shared_root)
        model.assert_not_called()
        self.assertNotIn("adapterStageBlocked", self.runner.state)

    def test_resume_preserves_a_still_broken_baseline_without_model_work(self):
        self.runner.args.shared_root = self.base / "shared"
        self.runner.state["adapterStageBlocked"] = {"reason": "Shared integration baseline failed: timeout"}
        with patch.object(parallel, "verify_baseline", side_effect=RuntimeError("catalog invalid")) as verify, \
                patch.object(self.runner, "_model") as model:
            self.assertFalse(parallel.recheck_shared_baseline(self.runner))
        verify.assert_called_once()
        model.assert_not_called()
        self.assertIn("catalog invalid", self.runner.state["adapterStageBlocked"]["reason"])

    def test_resume_does_not_clear_an_import_or_workspace_block(self):
        self.runner.args.shared_root = self.base / "shared"
        for block in ({"cityCode": "42", "reason": "Shared integration baseline failed: import incomplete"},
                      {"reason": "Qualification workspace preparation failed"}):
            self.runner.state["adapterStageBlocked"] = block.copy()
            with patch.object(parallel, "verify_baseline") as verify:
                self.assertFalse(parallel.recheck_shared_baseline(self.runner))
            verify.assert_not_called()
            self.assertEqual(self.runner.state["adapterStageBlocked"], block)

    def test_stopping_runner_does_not_recheck_baseline(self):
        self.runner.args.shared_root = self.base / "shared"
        self.runner.state["adapterStageBlocked"] = {"reason": "Shared integration baseline failed: timeout"}
        self.runner.stop_requested = True
        with patch.object(parallel, "verify_baseline") as verify:
            self.assertFalse(parallel.recheck_shared_baseline(self.runner))
        verify.assert_not_called()
        self.assertIn("adapterStageBlocked", self.runner.state)

    def test_shared_baseline_failure_blocks_before_model_work(self):
        self.runner.args.shared_root = self.base / "shared"
        with patch.object(parallel, "verify_baseline", side_effect=RuntimeError("coverage gate is broken")), \
                patch.object(self.runner, "_model") as model, \
                patch.object(parallel, "prepare_workspace") as prepare:
            self.assertFalse(parallel.advance_candidates(self.runner, [self.city], self.root))
        model.assert_not_called()
        prepare.assert_not_called()
        self.assertIn("coverage gate is broken", self.runner.state["adapterStageBlocked"]["reason"])
        self.assertNotEqual(self.runner._city_entry(self.city).get("qualification", {}).get("status"), "failed")

    def test_parent_test_failure_blocks_after_import(self):
        ws, isolation, document = self.isolated({"backend/parcels/adapter.js": "worker", "backend/test/source.test.cjs": "test"})
        with patch.object(Build, "test_ok", False):
            parallel._collect(self.runner, self.city, {}, {}, self.digest, isolation, document)
        self.assertEqual(self.runner.state["adapterStageBlocked"]["cityCode"], "42")

    def test_saved_worker_result_is_imported_on_resume_without_new_worker(self):
        ws, isolation, document = self.isolated()
        parallel._write(isolation["resultPath"], document)
        with patch.object(parallel, "prepare_workspace") as prepare, \
                patch.object(parallel, "admit_candidate", return_value={"status": "integrated", "summary": "resumed"}):
            self.assertTrue(parallel.advance_candidates(self.runner, [self.city], self.root))
        prepare.assert_not_called()
        self.assertEqual(self.runner._city_entry(self.city)["qualification"]["status"], "integrated")

    def test_live_previous_worker_refuses_recovery_portably(self):
        ws, isolation, document = self.isolated()
        parallel._write(ws["stateDir"] / "state.json", {"activeProcesses": [{"pid": os.getpid()}]})
        with patch.object(parallel, "finish_workspace") as finish:
            with self.assertRaisesRegex(RuntimeError, "still alive"):
                parallel._recover_interrupted(ws)
        finish.assert_not_called()

    def test_integrated_stage_is_reverified_as_ready_without_requalifying(self):
        ws, isolation, document = self.isolated()
        result = parallel._import_result(self.runner, self.city, {}, {}, isolation, document)
        result.update(status="integrated", receiptSha256=self.digest)
        self.runner._city_entry(self.city)["qualification"] = result
        def admit(parent, city, receipt, verified):
            self.assertEqual(verified["status"], "adapter-ready")
            return {"status": "integrated", "summary": "bindings reverified"}
        with patch.object(parallel, "admit_candidate", side_effect=admit) as admission, \
                patch.object(parallel, "prepare_workspace") as prepare:
            self.assertTrue(parallel.advance_candidates(self.runner, [self.city], self.root))
            self.assertFalse(parallel.advance_candidates(self.runner, [self.city], self.root))
        prepare.assert_not_called()
        self.assertEqual(admission.call_count, 1)
        self.assertEqual(self.runner._city_entry(self.city)["qualification"]["status"], "integrated")

    def test_reused_stage_is_revalidated_after_shared_runtime_sync(self):
        ws, isolation, document = self.isolated()
        result = parallel._import_result(self.runner, self.city, {}, {}, isolation, document)
        result.update(status="integrated", receiptSha256=self.digest)
        entry = self.runner._city_entry(self.city)
        entry["qualification"] = result
        @contextmanager
        def shared_write():
            (self.root / "backend/parcels/adapter.js").write_text("new shared adapter bytes")
            yield {"generation": "new"}
        self.runner.args.shared_root = self.base / "shared"
        self.runner._shared_write = shared_write
        with patch.object(parallel, "admit_candidate") as admission, \
                patch.object(parallel, "prepare_workspace") as prepare:
            self.assertTrue(parallel.advance_candidates(self.runner, [self.city], self.root))
        admission.assert_not_called()
        prepare.assert_not_called()
        self.assertEqual(entry["qualification"]["status"], "pending")
        self.assertIn("shared runtime changed", entry["qualification"]["summary"])
        self.assertEqual(len(entry["qualificationHistory"]), 1)
        self.assertNotIn(("42", self.digest), self.runner.validated_stages)

    def test_stop_reaches_both_workers_and_leaves_durable_results_for_resume(self):
        barrier = threading.Barrier(2)
        stopped = []
        def qualify(child, city, receipt, packet):
            barrier.wait(timeout=5)
            self.runner.stop_requested = True
            for _ in range(50):
                if child.stop_requested:
                    break
                threading.Event().wait(0.05)
            self.assertTrue(child.stop_requested)
            stopped.append(city["cityCode"])
            result = self.result(child, city)
            result["status"] = "interrupted"
            return result
        with patch.object(parallel, "prepare_workspace", side_effect=self.prepare), \
                patch.object(parallel, "finish_workspace"), patch.object(stage, "run_candidate", side_effect=qualify), \
                patch.object(parallel, "admit_candidate") as admit:
            parallel.advance_candidates(self.runner, [self.city, {"cityCode": "43"}], self.root)
        admit.assert_not_called()
        self.assertEqual(set(stopped), {"42", "43"})
        for entry in self.runner.state["cities"].values():
            self.assertEqual(entry["qualification"]["status"], "ready-isolated")
            self.assertTrue(Path(entry["qualification"]["isolation"]["resultPath"]).is_file())


if __name__ == "__main__":
    unittest.main()
