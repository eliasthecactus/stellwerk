# Exceptions

Sometimes a policy or a control cannot be followed for a while: a legacy system cannot use multi-factor authentication, a supplier has no certificate. ISO/IEC 27001 expects such a deviation to be known, approved by somebody responsible and limited in time. The register *Exceptions* holds them.

## Requesting an exception

1. Open *Exceptions* and click *New*. Anybody with the right to create exceptions can do this; the built-in role *Contributor* can.
2. Fill in:

| Field | Notes |
| --- | --- |
| *Description* | What deviates from what. |
| *Reason* | Why it cannot be avoided now. |
| *Scope* | Which systems, sites or people it covers. |
| *Compensating measures* | What lowers the risk in the meantime. The gap check asks for it. |
| *Risk level* | Your estimate. An exception with *High* or *Critical* should be linked to a risk. |
| *Valid from* and *Valid until* | Every exception ends. *Valid until* is required and may not be before *Valid from*. |

3. In the *Links* card, link the policies, controls or vulnerabilities it deviates from with the relation *exempts*. Without such a link it cannot be approved.
4. Optionally link the risk it leaves open with *related*.

An exception can also be requested through the MCP tool `request_exception`, which creates it and its links in one step. It cannot be approved there.

## Approving or rejecting

The *Approval* card on the exception shows what it deviates from and the decisions made so far. The buttons *Approve* and *Reject* appear for people with the permission *Exceptions: approve or reject* (role *ISMS Manager*), but not for the person who requested it or its owner: four eyes. For small teams the administrator can allow self-approval under *Settings*, *ISMS*, *Exceptions*.

The status *Approved* or *Rejected* can only be set this way, never by editing the record. A rejection needs a reason.

An approval is kept as a sealed statement: the text of the exception, its dates, the policies and controls it exempts (with the policy version) and the linked risks with their scores, together with who decided and when. A later change to the stored statement shows the mark *Seal broken*.

## When something changes

An approval covers what was approved and nothing else. If the description, reason, scope, compensating measures, dates or risk level of an approved exception change, or a policy or control is linked to it or unlinked from it with *exempts*, it goes back to *Requested* and the approval is marked as no longer in force. Changing the owner or the title does not.

## End and renewal

Each night an approved exception whose *Valid until* has passed becomes *Expired*. Until then the gap check shows it as serious. If it is still needed, click *Renew* on the *Approval* card: a new request with the same content and links is created, linked to the old one, with *Valid until* set to the longest duration from the settings (12 months unless changed). It must be decided again.

The status *Revoked* ends an exception early; *Closed* ends it when it is no longer needed.

## Where exceptions show up

- On a policy, control or vulnerability, the card *Exceptions* lists the exceptions that exempt it, those in force first.
- An approved exception sets the vulnerabilities it exempts to *Risk accepted*, and they go back to *Open* when it is no longer in force. This is the only way to accept the risk of a vulnerability, see [Vulnerabilities](./vulnerabilities.md#accepting-the-risk).
- The gap check (see [Gap check and AI](gap-check-and-ai.md)) reports exceptions without a target, high-risk exceptions without a risk, exceptions without compensating measures, exceptions that run longer than the settings allow and approved exceptions that have ended.
