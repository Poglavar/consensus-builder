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

What the first two districts show: what stands in the way is a neighbour. Harrow, as far as it
is mapped, checked with the low mansard (3 m in all, the ceiling the code allows a setback storey)
and ceilings measured from the geometry: of its 3,759 listed houses, built to their street's
storey cap, 81% cross the light plane of the plot beside them and 48% that of a plot on another
street; both can be waived by that plot's owner. 25 are excluded (built before 1918, or listed)
and 360 fail no test (10%). No street passes entirely: the best is 7 houses of 12. Havering and
Barnet, checked the same way, show the same picture:

| District | Streets | Listed houses | Plot beside | Other street | Excluded | Fail none |
|---|---|---|---|---|---|---|
| Harrow | 131 | 3,759 | 81% | 48% | 25 | 360 (10%) |
| Havering | 746 | 31,754 | 78% | 42% | 351 | 2,883 (9%) |
| Barnet | 966 | 36,598 | 80% | 48% | 1,149 | 2,801 (8%) |

A few streets pass entirely, nearly all estates of the 2010s (Albyns Close and Passive Close in
Havering; Dragons Way and Henry Darlot Drive in Barnet). The exceptions are of older houses:
Mallory Gardens in Barnet (22 of 22, built 1967–75) and Chelmsford Avenue in Havering (31 of
33, 1950–66).

## Open items

1. **House facts.** Heights are measured: the estimate asks the app's
   [height survey](vocabulary.md#height-survey) (the Environment Agency's 1 m laser survey in
   England) for every building. Build dates come from energy certificates: an age band per home,
   keyed by its address number (UPRN), under the Open Government Licence apart from the address
   fields. They are the register `energy-certificates` of the shared API, beside Colouring Britain
   (`api/scripts/import-energy-certificates.js` in `cadastre-data`), imported for Havering, Barnet
   and Harrow, so the building facts give these dates with no change here. Of the listed houses
   66% are dated in Havering, 79% in Barnet and 85% in Harrow. The certificates also say what each home is, so a
   building of flats is not listed as a house. Still open:
   - Dates the certificates do not give. A home with no certificate has none, and the band
     1900–1929 does not say which side of 1918 a house stands on. So the pre-1918 exclusion is
     undecided for 41% of Havering's listed houses. (The historic limit, which asks the date of
     every building within reach, is undecided only on streets whose cap is four storeys or more:
     a house of three passes it either way.) Payoff of a second source of dates: more houses that
     can read "clear". Effort: not yet looked into.
   - More districts. Effort per district: the certificate service's download for its local
     authority (signed in with GOV.UK One Login; the link comes by email) and one import run on
     the server from a copy without the address fields; Ordnance Survey's open address points
     (620 MB) are read once for the homes' places. The whole of England and Wales at once (about
     3 GB zipped) needs an import that does not hold the homes in memory.
   - Building outlines. A district is only as complete as its outlines in OpenStreetMap: Harrow
     has 11,033 where at least 59,000 homes hold a certificate, so 603 of its 808 streets show
     fewer than ten houses and are not listed. Payoff of a second source of outlines: the rest of
     such districts. Effort: not yet looked into.
   - Local prices. The league prices every street at London's one sale price (18,729 pounds per
     m²), which overstates the pounds in outer districts; the order of streets within a district
     is the order by added floor area per house either way. Payoff of a price per district:
     pound figures a resident can believe. Effort: not yet looked into.
   - Households: Ordnance Survey's open address points per outline. Payoff: gain per household
     rather than per mapped outline, and the count a vote needs. Effort: one import.
2. **Which districts.** Havering, Harrow and Barnet are the first three (the owner's choice). After
   them the Office for National Statistics' price to earnings ratio orders the rest (2025:
   Kensington and Chelsea 25.2, Richmond 17.6, Westminster 16.0, Elmbridge 15.7, St Albans 15.0,
   Barnet 14.9). Strong Suburbs suits the interwar districts (Barnet, Harrow, Redbridge, Merton,
   Ealing); the older ones are Living Tradition's. A district takes about five hours of paced
   reads, then about ten seconds a street to check (Havering's 1,554 streets: under four hours),
   one district at a time, since a check holds the whole district in memory. Scans are resumable
   and belong on a server.
3. **Draft the top street.** A plan that raises each changeable house to the storeys its check
   passed, with a mansard, built by the authoring code the Block editor and MCP share, claiming the
   code. No vote is drafted: a vote needs the street's own residents, which a bot must not invent.
4. **Run and publish.** One street a day, from a borough picked at random, replaces the six-city
   courtyard run: persona, schedule, run record and outcome check. The bot publishes its proposals
   itself (the owner's decision of 3 December 2026). Endorsing stays outside the site: a person
   who backs a proposal shares its link (the share buttons) and takes it to a council by email
   (the owner's decision of 4 December 2026). Open within it:
   - What a proposal holds when no resident is known. Made-up residents on a real street could be
     taken as genuine by its real neighbours, so the owner prefers an agreement with no named
     parties: each party is "the owners and occupiers of" a parcel, voting is off, and anyone can
     turn it into a real vote by adding its parties and publishing that as a new agreement. It
     carries the plan, the code, the decision rule and the house-by-house check. Effort: a state
     of the agreement record and its validation, the panel without voting, a "start a vote from
     this" action, and the same through MCP.
   - Where a random borough's facts come from. Build dates come from energy certificates, so far
     imported for Havering, Harrow and Barnet only; each further borough needs its certificates
     downloaded and imported first. A borough's street checks take 1–9 hours on valhalla (Harrow,
     809 streets: 42 min; Havering, 1,554: 4.3 h; Barnet, 2,555: 8.7 h), on top of reading its
     plots and heights; one chosen street then takes about ten seconds to check.
   - Who may publish under the bot's name. A record's author is text its publisher wrote, so
     anyone can publish as "affordabot" and appear on its page. Payoff of reserving the personas'
     names on the server: the bot's page lists only its own work. Effort: one check where designs
     and agreements are published, and a key for the bot.
5. **A league page** on the site, so a resident can find their street.
6. **More codes on the same funnel:** Create Mews blocks, Living Tradition terraces (the estimate
   already judges each building), and the 2026 national policy's own conditions for mansards and
   homes within curtilages as a rule set.
7. **A country-wide first pass** by small area (density cap, share of homes built before 1919,
   prices) to choose districts and neighbourhoods before any five-hour scan.
