# Data protection

Stellwerk keeps the register of processing activities that the Swiss Data Protection Act (DSG Art. 12) and the GDPR (Art. 30) ask for, says per activity whether a data protection impact assessment (DPIA) is needed, and records the DPIA with a sealed sign-off. The DSG framework under *Frameworks* rates the requirements; these two registers are the work behind them.

## Processing activities

Register *Processing activities* (prefix `PRA`). Statuses: *Draft*, *Active*, *Retired* (closed).

| Field | Notes |
| --- | --- |
| *Our role* * | Controller, joint controller or processor. Filter the list by this field to see the activities you perform for customers. |
| *Controller* | Name and contact of the controller, when you act as processor |
| *Purpose* * | |
| *Legal basis* | The DSG needs a justification only where processing infringes personality rights; the GDPR always needs a legal basis |
| *Data subjects*, *Categories of personal data* | |
| *Sensitive personal data*, *Profiling*, *Systematic monitoring of public areas*, *Scale* | Section *Risk to the people concerned*: the answers decide whether a DPIA is needed |
| *DPIA* | Computed, see below |
| *Recipients*, *Disclosed abroad*, *Countries*, *Safeguard* | Section *Disclosure* (DSG Art. 16 and 17) |
| *Retention*, *Security measures* | |
| *Next review* | |

Link what belongs to an activity:

- the systems it uses: assets, with *depends on*. They inherit its confidentiality need, see [Protection needs that flow](./risk-method.md#protection-needs-that-flow);
- the processors: suppliers, with *provided by*;
- the controls that protect the data, with *related*;
- the DPIA, with *related*.

Fewer than 250 employees: DSG Art. 12 para. 5 exempts you from the register, unless sensitive data is processed on a large scale or there is high-risk profiling. Stellwerk does not switch anything off for this; the register is good practice anyway.

### Is a DPIA needed?

The field *DPIA* follows DSG Art. 22 para. 2 and GDPR Art. 35 para. 3:

| Result | When |
| --- | --- |
| *Required* | Sensitive personal data on a large scale, high-risk profiling, or systematic monitoring of public areas on a large scale |
| *Recommended* | Sensitive personal data, profiling, or systematic monitoring of public areas, on a smaller scale |
| *Not required* | None of the above |
| *Not assessed* | The questions of the section *Risk to the people concerned* are not answered |

The card *Impact assessment* on the activity shows the result with the reasons, the DPIAs linked to it and whether they are signed off. With *Required* or *Recommended*, *Start a DPIA* creates one and links it. The rule is a hint: people decide in the end.

## DPIAs

Register *DPIAs* (prefix `DPI`, section *Data protection*). Statuses: *Draft*, *In review*, *Signed off*, *FDPIC consultation*, *Closed* (closed).

| Field | Notes |
| --- | --- |
| *Planned processing* | |
| *Necessity and proportionality* | |
| *Risks to the people concerned* | Record them as risks of the category *Data protection* as well, and link them: they are rated with the same [risk method](./risk-method.md) |
| *Planned measures* | |
| *Residual risk* | Low, medium or high |
| *Data protection advisor consulted*, *Opinion of the advisor* | DSG Art. 10 and 23 para. 4 |
| *FDPIC consultation*, *Answer of the FDPIC* | Not needed, needed, submitted, answered |
| *Next review* | |

### Sign-off

The card *Sign-off* on a DPIA shows the processing activities and risks it covers and the sign-offs so far. *Sign off* needs:

- the permission *DPIAs: sign off* (`dpias.sign_off`, part of `dpias.*`, so the role *ISMS Manager* has it);
- the fields *Necessity and proportionality*, *Risks to the people concerned*, *Planned measures* and *Residual risk*;
- at least one linked processing activity.

The sign-off is a sealed decision: the text of the DPIA, the linked activities and the risks with their scores are kept as they were, with who signed and when. The statuses *Signed off* and *FDPIC consultation* are set only by it.

- With a residual risk of *Low* or *Medium* the DPIA becomes *Signed off*.
- With *High*, and no answer of the FDPIC recorded yet, it becomes *FDPIC consultation* and the field *FDPIC consultation* is set to *Needed* (DSG Art. 23 para. 1). Once the answer is in, record it and sign off again.

A change to a signed text after the sign-off is shown on the card (*Changed since the sign-off*) and reported by the gap check. *Sign off again* replaces the earlier sign-off; the earlier one stays visible as *replaced*.

The data protection advisor is set under *Settings → Risk and incidents → Data protection* and named on the card.

## Incidents

An incident linked to a processing activity with sensitive personal data raises the gap *Check whether the authority must be notified* from medium to serious, also when the field *Personal data involved* is not ticked.

## Gap check

| Gap | Severity |
| --- | --- |
| A DPIA is required, but no linked DPIA is signed off | Serious |
| Personal data goes abroad without a safeguard | Serious |
| No retention | Medium |
| No security measures and no linked control | Medium |
| A linked supplier with access to personal data was never assessed | Medium |
| DPIA with a high residual risk, FDPIC not consulted | Serious |
| DPIA changed after the sign-off | Medium |
| The DSG framework is rated, but no processing activity is recorded | Medium |

## Reports

The built-in report type *Register of processing activities* lists all open activities with the content DSG Art. 12 para. 2 asks for, their security measures, and the DPIAs. Fill in the controller and the advisor when you create the report, and publish it as PDF to show the FDPIC on request. A CSV export of the register works from the list as for every register.

## AI assistant

`isms_overview` counts the processing activities, those that need a DPIA, and those of them without a signed-off one.
