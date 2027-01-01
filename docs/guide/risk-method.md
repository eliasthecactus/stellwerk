# Risk method and threat catalogue

ISO/IEC 27001 6.1.2 asks for risk criteria that give consistent and comparable results. In Stellwerk these criteria are the **risk method**: the scales for likelihood and impact, what each level means, how scores are banded, and the scale for the protection needs of assets. The **threat catalogue** lets people build a risk from named threats and weaknesses instead of free text.

## The risk method

An administrator edits it under *Settings → Risk and incidents → Risk method*.

| Part | What it holds |
| --- | --- |
| *Likelihood* | 3 to 6 levels, each with a name and what it means, for example *Likely: about once a year*. |
| *Impact* | 3 to 6 levels, the same way. |
| *What an impact means* | Up to 8 dimensions (money, operations, legal, reputation, people) with one text per impact level, for example *Financial, Major: 1 to 10 million*. They guide people when they rate; a risk keeps one impact value. |
| *Score bands* | 2 to 6 bands of the score, from score 1 upward, each with a name and a colour. They colour badges, heat maps and reports. |
| *A risk counts as high from score* | Used by the gap check (*high risk without a residual rating*, *high risk is accepted*) and the report figure *High risks*. |
| *Protection needs of assets* | 3 to 5 levels for confidentiality, integrity and availability of assets. |

Names and meanings are edited per language: switch between *English* and *Deutsch* at the top of the card. A text left empty in one language shows the other.

The score is always likelihood × impact. With 5 levels each it goes from 1 to 25, with 4 × 4 from 1 to 16. The risk appetite (on the same page) cannot be higher than the highest score.

When people rate a risk, the buttons show the level names. Hovering or choosing a level shows its meaning, and for impact what each dimension means at that level.

### Defaults

An installation that changes nothing works as before version 0.29: five levels each, bands *Low* (1 to 4), *Moderate* (5 to 9), *Significant* (10 to 14), *High* (15 to 25), and a risk counts as high from 15. Protection needs have five levels.

### Changing the number of levels

Names, meanings, dimensions and bands can be changed at any time. Changing the number of levels of a scale on which records are already rated needs a decision about the existing ratings:

1. Add or remove a level. The card shows, for each old value, how many ratings use it and which new value it becomes. Stellwerk proposes a mapping that keeps the lowest and highest level; change it where needed.
2. Click *Save risk method* and confirm.

Stellwerk then, in one step:

- sets every rating to its new value and computes the scores again;
- revokes formal risk acceptances when likelihood or impact changed, because they were given for a score on the old scale. The gap check names the risks above the appetite again, and someone has to accept them anew;
- writes one entry to the audit log with the old and new sizes and the mapping.

## Protection needs that flow

Processes and the personal data they handle set what the systems behind them need; the systems inherit it (maximum principle, BSI 200-2):

| From | Link | To | What flows |
| --- | --- | --- | --- |
| Business impact analysis | *depends on* an asset | the asset | Availability, from the criticality and the RTO |
| Processing activity | *depends on* an asset | the asset | Confidentiality (sensitive or other personal data) and integrity |
| Asset A | A *depends on* asset B | asset B | All three: what A needs, set or derived |
| Asset | *affects* a risk | the risk | The highest need of the affected goals as the lowest impact |

Which level a process or an activity asks for is set under *Settings → Risk and incidents → Protection needs that flow*. By default: criticality *Medium* gives availability 2, *High* 4, *Critical* 5; an RTO of at most 4 hours gives 5, 24 hours 4, 72 hours 3; sensitive personal data gives confidentiality 4, other personal data 3; integrity 2. The highest level counts.

An asset shows the result in the card *Derived protection needs*: per goal the value set, the derived value and the records it comes from. The derived value never overwrites the one set. *Take over the derived values* sets the higher derived values as the asset's own. Where a value is set lower on purpose, for example because the load is spread over several systems (distribution effect), say why in *Reason for a different need*.

A risk linked to an asset with *affects* gets the field *Lowest impact from the assets*: the highest need of the asset for the protection goals of the risk's linked threats (all three without threats), converted to the impact scale. When people rate a lower impact, the form says so.

Everything is computed again after each change that can move it: a rating, a link, a status, the settings or the protection scale. A cycle of dependencies is followed only until nothing changes, and no value comes back to the asset it started from. When the protection scale gets fewer or more levels, the levels in these settings move with the mapping.

| Gap | Severity |
| --- | --- |
| An asset need set lower than derived, without a reason | Medium |
| A risk's impact below the lowest impact from its assets | Minor |

The report type *Protection needs* lists all assets with the values set and derived.

## Threat and weakness catalogue

The register *Threats and weaknesses* starts empty. Write your own entries, or take them from the [templates](./templates.md#sets-of-entries) in German or English. *From a template* in the register leads to two sets:

- *Elementary threats*: the 47 elementary threats of the BSI IT-Grundschutz (G 0.1 to G 0.47), with short titles and descriptions in Stellwerk's own words and the BSI number as code;
- *Common weaknesses* (W 1 to W 26), such as missing patches, weak authentication or a flat network.

Up to version 0.40 the register came filled with the threats and the first eight weaknesses. They stay when you update.

Each entry says which protection goals it endangers and which Annex A controls usually counter it (*Controls that usually counter it*, for example "8.7, 8.13"). Entries can be changed, added and retired like any record.

### On a risk

The card *Threats and weaknesses* on a risk:

- *From the catalogue* opens the catalogue with a search. A threat is linked to the risk with *threatens*, a weakness with *related*.
- *Suggested controls* lists the Annex A controls the linked entries call for. Controls named by several entries come first. Tick the ones that fit and click *Link chosen controls*: they are linked with *mitigates*. Controls already linked are marked.

The free-text fields *Threat* and *Vulnerability* stay for cases the catalogue does not cover.

## Reports

The report module *Risk method* prints both scales with their meaning and the score bands, as auditors ask for the risk criteria. A report keeps the method it was made with: heat maps, score colours and the *Risk method* module of a published report do not change when the method changes later. Reports published before 0.29 keep the colours they had.

## Gap check

| Gap | Severity |
| --- | --- |
| A risk beyond *Identified* names no threat: none linked from the catalogue and the field *Threat* empty | Minor |

## AI assistant

`isms_overview` includes the risk method, so an assistant can say "likelihood 4 (likely)". The tool `suggest_controls` lists the threats of a risk and the controls they suggest, and can link chosen ones.
