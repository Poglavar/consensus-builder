<!-- Navigation between current product guides, developer setup and specialist references. -->
# Documentation

[Project overview](../readme.md) · [Live app](https://urbangametheory.xyz/) · [Local development](development.md)

## Use the app

- [App controls and agent help topics](app-help.md).
- [Start here and watch the twelve walkthroughs](https://urbangametheory.xyz/how-to-use.html#videos).
- [Buildings and building rules](https://urbangametheory.xyz/how-to-use-buildings.html).
- [Parks, squares and lakes](https://urbangametheory.xyz/how-to-use-park-square.html).
- [Land readjustment and owner allocations](https://urbangametheory.xyz/how-to-use-reparcellization.html).
- [Roads, rail and stations](https://urbangametheory.xyz/how-to-use-road.html).
- [Views, comparisons and counterproposals](https://urbangametheory.xyz/how-to-use-views.html).
- [Croatian guides](https://urbangametheory.xyz/kako-koristiti.html) and [roadmap](https://urbangametheory.xyz/roadmap.html).

The videos recorded on 26 October 2026 include English narration, captions and transcripts. Each is embedded beside the relevant written procedure. Local application, publication, a shared composition, named-plan membership, owner acceptance and execution evidence are distinct states. An execution status or source event does not prove payment, legal registration or physical construction; see the [domain vocabulary](vocabulary.md) for the current boundaries.

## Develop and integrate

- [Local development](development.md) and [test scope](development.md#verify-a-change).
- [Refactoring candidates for the 3D view and proposal manager](controller-refactoring.md).
- [Responsiveness](responsiveness-audit.md) describes startup, lists, plan analysis, map rendering and repeatable performance workloads.
- [API and agent quickstart](https://api.urbangametheory.xyz/docs/agents).
- [Agent runtime](../backend/agents/README.md).
- [Restatements of existing situations and plans](../restatements/README.md).

The protocol build is maintained on `colosseum-worlds-fair`. Its [architecture](https://github.com/Poglavar/consensus-builder/blob/colosseum-worlds-fair/docs/architecture.md), [protocol contracts](https://github.com/Poglavar/consensus-builder/blob/colosseum-worlds-fair/docs/protocol.md), [reproducible build](https://github.com/Poglavar/consensus-builder/blob/colosseum-worlds-fair/docs/hackathon-build.md) and [Solana programs](https://github.com/Poglavar/consensus-builder/tree/colosseum-worlds-fair/blockchain/solana) describe that branch. They do not imply that every integration is enabled on every branch or location.

## Documents by subject

Each document describes a current contract, an open plan or research. Verification evidence belongs in commit messages and tests, not here.

**Domain model and records**

- [Vocabulary](vocabulary.md): the glossary of current definitions; read it before changing a record or behavior.
- [Plan, design and agreement](plan-design-agreement.md): the record contract, with [proposal history](rethink-proposals.md) and [open ground](PARCEL-OPTIONAL.md) behind it.
- [Developer crowdfunding](developer-crowdfunding.md) covers investor contracts, contributions, whole-apartment reservations, payouts and refunds.
- [Projections](projections.md) and [protocol](protocol.md): metric geometry anywhere on the globe; identifiers, schemas and trust model.
- [Geometry tolerances](geometry-tolerances.md): one function per geometric question for every stage, one coordinate grid, and the plan to reach them.
- [Lens model](lens-model.md), [community consultations](community-consultations.md), [ownership adapters](ownership-adapters.md).
- [Land readjustment](land-readjustmend.md), [unsurveyed ground](unsurveyed-ground.md), [impact resolver](impact-resolver.md).
- [Location first](location-first.md), [saved workspace](saved-workspace.md), [portable plan files](portable-plan-files.md), [IPFS storage](ipfs-storage.md).
- [Short links](short-links.md): numbered `/p/342/3`-style links against CID prefixes and a short domain; an open plan.
- [CityGML and CityJSON](citygml.md): CityGML/CityJSON imports wherever they exchange what we import and exports beside our own files (Vienna's building source built), and the mapping onto CityGML and LADM.

**Editing and the map**

- [Design language](design-language.md): components, tokens, messages and element names. [Click stack](click-stack.md), [dividers](dividers.md), [language expansion](language-expansion.md).
- Roads and rail: [road editor](road-editor.md), [corridor elevation](corridor-elevation.md) and its [levels plan](corridor-levels-plan.md), [road in a parcel](road-in-parcel.md), [schelling plans](schelling-parcels.md).
- Buildings: [urban rules and massing](urban-rule-massing.md), [freeform buildings](freeform-building.md), [floor plans](floor-plans.md), [building floor models](building-floor-models.md), [IFC import](ifc-import.md), [planning rule audit](planning-rule-audit.md), [area estimate](area-estimate.md) (command line).
- [Agreement editor](agreement-editor.md), [accessible map editing](accessible-map-editing.md), [Bogotá agreement demo data](demo/bogota-agreements/README.md), [build-out timeline](buildout-timeline.md), [Agent city](agent-city.md).

**Sources and cities**

- [Source adapters](source-adapters.md), [frontend source configuration](frontend-source-configuration.md), [Atlas public sources](atlas-public-sources.md), [economic sources](economic-sources.md), [world parcels](world-parcels.md).
- [GUP scenario integration](gup-scenario-integration.md), [Bogotá POT source](bogota-pot-source.md), [Alatau general plan source](alatau-genplan-source.md), [Astana general plan source](astana-genplan-source.md), [Kazakhstan planning and building sources](reports/Kazakhstan%20planning%20and%20building%20sources.md), [land use and zoning standards research](zoning-standards-research.md), [planning usage and diagnostics](planning-usage-and-diagnostics.md).
- [Alatau neighbourhood alternatives](demo/alatau-neighbourhoods/README.md): published courtyard and garden plans with small building plots and editable plan files.
- [Almaty general plan and detailed plans](almaty-plan-source.md).
- [Alatau investment and apartment rights](reports/Alatau%20investment%20and%20apartment%20rights.md) covers the four tradable house proposals, state-land decisions, developer funding and off-plan apartment sales.
- [Effects on neighbours](neighbour-effects.md): garden sunlight, sky from facing walls and facing distances a design or plan takes from the plots around it, and where they show.
- [Permitted massing for plan-made parcels](permitted-plan-parcels.md): how cadastral parcels, government-plan lots and applied design plots receive their permitted massing.
- [UPU permitted-layer integration](upu-permitted-layer-integration.md): research and proposed source-to-rule model using the Staro Trnje–Savica UPU.
- [Source loading plan](source-loading-plan.md): open plan for buildings on the parcel cell grid with a view budget, area-limit errors apart from outages, sources that load and fail independently, and 3D panning in steps.
- [Building facts](building-facts.md): one question for an existing building's height, storeys or build date over a city's ordered list of sources, asked once a session and in batches; an open plan.

**3D views**

- Model view: [ground](3d-ground.md), [life](3d-life.md), [Overture scenery](overture-buildings.md), [Zagreb buildings performance](BUILDINGS-3D-PERFORMANCE.md), [OSM 3D world](osm-3d-world.md).
- Photo view: [Google 3D Tiles](realistic-3d.md), [terrain fitting](3d-terrain-fitting.md), [seams review](photoreal-seams-review.md), [elevation realism](elevation-realism.md).

**Markets and chain**

- [Purchase and sale offers](property-offers.md): apartment bids and listings, parcel bundles, lens qualification and Solana settlement.

- [Blockchain flows](blockchain-flows.md): reading and minting designs, plans and agreements on the connected chain without our server; an open plan.
- [LMSR market](lmsr-market.md), [betting on agreements](betting-lmsr-points.md), [betting instrumentation](betting-instrumentation.md), [San Francisco demos](sf-agreement-bets.md), [prediction market research](prediction-market-integration.md), [city meme token](citymemetoken.md).
- [ENS](feature-ens-readme.md) and [Canton/DAML](feature-daml-readme.md): dated integration notes; verify the configuration before a chain operation.

**Agents and MCP**

- [Human–AI map editing: accessibility, ergonomics and next steps](student-ai.md).
- [MCP design of record](mcp.md), [workflow](mcp-workflow.md), [editing contract](mcp-editing.md), [agent working plan](agent-working-plan.md) (open plan), [Affordabot for England](affordabot-england.md) (open plan), [directory listings](mcp-directory-submissions.md).
- [Chat with an agent inside the app](chat-agent.md): hosted drafting and editing through the public MCP tools, private conversations, spend caps and model evaluation.

**Hackathon and plans**

- [Scope manifest](HACKATHON.md), [architecture](architecture.md), [build and verification](hackathon-build.md).
- [Streamline plan](streamline.md), [backlog](BACKLOG.md), [dependency security](dependency-security.md).
