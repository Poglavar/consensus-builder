#!/usr/bin/env node
// Publishes the archived plans (README.md): the designs of archive-designs.mjs and one agreement per plan,
// through backend/scripts/lib/restatement-publish.mjs.
//
//   node build-and-upload.mjs --dry-run [--plan <key>]
//   node build-and-upload.mjs --designs --api <api> [--origin <app>] --apply
//   node build-and-upload.mjs --capture --app <app> --api <api>
//   node build-and-upload.mjs --agreement --api <api> [--origin <app>] [--app <app>] --apply

import { runRestatementCli } from '../../backend/scripts/lib/restatement-publish.mjs';
import { PLAN_KEYS, archivePlan } from './archive-designs.mjs';

await runRestatementCli({
    script: 'restatements/geoportal-arhiva/build-and-upload.mjs',
    describe: 'the plans from the Geoportal archive (DUP Zapruđe, PUP Središće, UPU Gradišćanska)',
    planKeys: PLAN_KEYS,
    plans: async () => PLAN_KEYS.map(archivePlan)
});
