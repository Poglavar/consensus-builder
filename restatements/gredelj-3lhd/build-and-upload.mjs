#!/usr/bin/env node
// Publishes the Gredelj study restatement (README.md): freeform building designs grouped by the parcels they
// bind, the study's parks and squares (gredelj-designs.mjs, from the committed data) and one agreement over
// them, through backend/scripts/lib/restatement-publish.mjs.
//
//   node build-and-upload.mjs --dry-run
//   node build-and-upload.mjs --designs --api <api> [--origin <app>] --apply
//   node build-and-upload.mjs --capture --app <app> --api <api>
//   node build-and-upload.mjs --agreement --api <api> [--origin <app>] [--app <app>] --apply

import { runRestatementCli } from '../../backend/scripts/lib/restatement-publish.mjs';
import { PLAN_KEY, gredeljPlan } from './gredelj-designs.mjs';

await runRestatementCli({
    script: 'restatements/gredelj-3lhd/build-and-upload.mjs',
    describe: 'the Gredelj urban revitalization study (3LHD)',
    planKeys: [PLAN_KEY],
    plans: async () => [gredeljPlan()]
});
