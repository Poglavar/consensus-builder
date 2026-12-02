<!-- Open plan: Affordabot re-aimed at England, as the finder of streets where neighbours could vote themselves more homes. -->
# Affordabot for England

An open plan. Affordabot drafted one courtyard a day on a vacant plot in six overseas cities
([operations](../backend/agents/AFFORDABOT.md)); that run is paused. This plan re-aims it at England.
The owner agreed the purpose below on 2 December 2026, "for now"; the first stages are built.

## Purpose

Find the streets and blocks where the households, acting together under a published rule, could
add homes and each come out ahead, and show each one rule by rule. The bot does not look for sites
a developer could buy.

- **England has no building by right.** Nearly every change needs someone's consent, so who can act
  depends on whose consent is missing. Developers, land promoters and their site-finding tools work
  where the planning authority's consent is the gap, on land one owner controls.
- **Nobody screens where the neighbours' consent is the gap.** No tool or study lists the streets
  suited to a street vote, the terraces suited to mansards, the blocks suited to mews houses or the
  adjoining plots their owners could redevelop together (searched 2 December 2026). No one can buy a
  street, so no one is paid to look.
- **The rules can be checked by machine.** The app already judges a plan against three published
  codes ([Strong Suburbs, Living Tradition and Create Mews](../frontend/js/planning/eligibility.js)),
  and a borough has about 1,600 streets with buildings. Checking them all is patient work no person
  will do.
- **The app turns a find into something the street can act on:** the plan in 3D, the effects on
  each neighbour, the compensation owed, and the vote.

## What makes a street suitable

A street is suitable by what its households stand to gain and how little stands in the way. No
score hides these; the league lists each as its own column.

| Question | Read from |
|---|---|
| What does each household gain? | Added floor area at the city's sale price less the all-in build cost |
| How many homes does it add? | Added floor area at Plan stats' flat size |
| Does the code allow it? | The street code check of every house: listing, build date, density cap, historic limit, designations, light planes |
| Who else must agree? | The plots on other streets whose light planes it crosses |
| How sure is it? | The houses whose build date and height a source states |
| Is it needed there? | The district's house price to earnings ratio |

## Legal route

A street vote is not yet a legal instrument: section 106 of the Levelling-up and Regeneration Act
2023 is in force only for making regulations, and none has been made
([legislation.gov.uk](https://www.legislation.gov.uk/ukpga/2023/55/section/106), read 2 December
2026). A plan and vote made here are evidence of what a street wants. Three routes use that
evidence now:

- **A joint planning application.** The National Planning Policy Framework of 17 August 2026 gives
  substantial weight to homes from mansards, roof-line infill, taller corner buildings and extra
  homes within curtilages (policy L2), says schemes within settlements should raise local density
  (L3) and that development within settlements should be approved unless its harm substantially
  outweighs its benefit (S4)
  ([chapter 12](https://www.gov.uk/guidance/national-planning-policy-framework-chapter-12-making-effective-use-of-land-l1-3)).
  Its two conditions are the street scene and the neighbours' daylight and privacy: what a street
  plan and its neighbour agreements settle.
- **A design code or local development order** adopted by the council for that street.
- **A street vote development order**, once the regulations are made.

## Funnel

One funnel, with these terms in every report: **areas → streets → checked → listed → drafted →
published**.

| Stage | What happens | State |
|---|---|---|
| Areas | The districts to scan, least affordable first | Open (item 2) |
| Streets, checked | Every building of a district measured and judged street by street | Built: [area estimate](area-estimate.md) |
| Listed | The streets of houses ranked by gain per house | Built: [street league](area-estimate.md#street-league) |
| Drafted | The top street as a plan in the app | Open (item 3) |
| Published | The plan public, with its evidence | Open (item 4) |

## Open items

1. **House facts.** Heights are measured: the estimate asks the app's
   [height survey](vocabulary.md#height-survey) (the Environment Agency's 1 m laser survey in
   England) for every building. Still missing on most suburban streets (Havering: 9% of buildings
   dated), so the check returns "possible", never "clear":
   - Build dates: energy certificates carry an age band per home, keyed by its address number
     (UPRN), under the Open Government Licence apart from the address fields. Payoff: the pre-1918
     exclusion and the historic limit decided for most houses. The import is built in the shared
     API (`api/scripts/import-energy-certificates.js` in `cadastre-data`: the register
     `energy-certificates` beside Colouring Britain), so the building facts give these dates with
     no change here. Effort left per district: the certificate service's download for its local
     authority (signed in with GOV.UK One Login; the link comes by email), Ordnance Survey's open
     address points once (620 MB), one import run, and a rerun of the estimate. The whole of
     England and Wales at once (about 3 GB zipped) needs an import that does not hold the homes in
     memory.
   - Households: Ordnance Survey's open address points per outline. Payoff: gain per household
     rather than per mapped outline, and the count a vote needs. Effort: one import.
2. **Which districts.** Havering is scanned; Barnet and Harrow follow (the owner's choice). After
   them the Office for National Statistics' price to earnings ratio orders the rest (2025:
   Kensington and Chelsea 25.2, Richmond 17.6, Westminster 16.0, Elmbridge 15.7, St Albans 15.0,
   Barnet 14.9). Strong Suburbs suits the interwar districts (Barnet, Harrow, Redbridge, Merton,
   Ealing); the older ones are Living Tradition's. A district takes about five hours of paced
   reads and as long again to check its streets, so scans are resumable and belong on a server.
3. **Draft the top street.** A plan that raises each changeable house to the storeys its check
   passed, with a mansard, built by the authoring code the Block editor and MCP share, claiming the
   code. No vote is drafted: a vote needs the street's own residents, which a bot must not invent.
4. **Run and publish.** One street a day replaces the six-city courtyard run: persona, schedule,
   run record, outcome check and outreach queue. Publishing is a decision of the owner per release.
5. **A league page** on the site, so a resident can find their street.
6. **More codes on the same funnel:** Create Mews blocks, Living Tradition terraces (the estimate
   already judges each building), and the 2026 national policy's own conditions for mansards and
   homes within curtilages as a rule set.
7. **A country-wide first pass** by small area (density cap, share of homes built before 1919,
   prices) to choose districts and neighbourhoods before any five-hour scan.
