#!/usr/bin/env node
// Publishes "Borovje – urbani blokovi", an alternative to UPU Borovje – zona jug on the same ground:
// the plan's collector with a grid of streets, closed perimeter blocks cut into one lot per building,
// parks of the plan's area and the plan's floor area, and one agreement over them, through
// backend/scripts/lib/restatement-publish.mjs. The designs are built from data/urban-blocks.json
// (urban-blocks.mjs, borovje-designs.mjs).
//
//   node build-urban-blocks.mjs --dry-run
//   node build-urban-blocks.mjs --designs --api <api> [--origin <app>] --apply
//   node build-urban-blocks.mjs --capture --app <app> --api <api>
//   node build-urban-blocks.mjs --agreement --api <api> [--origin <app>] [--app <app>] --apply

import { log, runRestatementCli } from '../../backend/scripts/lib/restatement-publish.mjs';
import { PLAN_KEYS, urbanBlocksPlan } from './borovje-designs.mjs';

await runRestatementCli({
    script: 'restatements/upu-borovje/build-urban-blocks.mjs',
    describe: 'the "Borovje – urbani blokovi" alternative',
    planKeys: [PLAN_KEYS.urbanBlocks],
    plans: async () => {
        const plan = await urbanBlocksPlan();
        log(`urban blocks: ${plan.blocks.buildings} buildings, footprint ${plan.blocks.footprintM2} m², floor area ${plan.blocks.floorAreaM2} m² (new ${plan.blocks.newFloorAreaM2} m², official plan ${plan.blocks.officialFloorAreaM2} m²), parks ${plan.blocks.parkM2} m²`);
        return [plan];
    }
});
