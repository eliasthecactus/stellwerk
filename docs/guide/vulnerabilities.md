# Vulnerabilities

The register *Vulnerabilities* (prefix `VUL`) holds the technical vulnerabilities you know about: from Tenable, a penetration test, a supplier notice, a CERT or NCSC warning, or found by hand. Each record is one vulnerability with the hosts it was found on. Stellwerk computes the deadline to fix it, follows the hosts to the asset register, and adds what the public databases know about its CVEs: ISO/IEC 27001 A.8.8, NIS 2 Art. 21 para. 2 e, and the IKT-Minimalstandard.

Findings from Tenable Vulnerability Management or Tenable Security Center are imported by the Tenable connection, see [Integrations](../admin/integrations.md#tenable) for setting it up. Nothing is ever written back to Tenable.

## The register

Statuses: *Open*, *In progress*, *Fixed* (closed), *Risk accepted* (closed), *False positive* (closed), *Reopened*.

| Field | Notes |
| --- | --- |
| *CVE* | One or more CVE IDs, comma-separated, for example `CVE-2024-3400` |
| *Severity* * | Critical, High, Medium, Low |
| *Source* | Tenable Vulnerability Management, Tenable Security Center, Penetration test, Found by hand, Supplier notice, CERT or NCSC warning |
| *Scanner plugin* | The plugin ID of the scanner, if any |
| *Description*, *Solution* | The solution in Markdown |
| *CVSS base score*, *CVSS vector* | Section *Rating*. From Tenable, from the NVD when empty, or set by hand |
| *VPR (Tenable)* | The Vulnerability Priority Rating of Tenable, kept up to date by the import |
| *Known exploited (CISA KEV)*, *Due date given by CISA* | Computed from the CISA catalogue of exploited vulnerabilities |
| *EPSS*, *EPSS percentile* | Computed: how likely the CVE is to be exploited in the next 30 days (FIRST). With several CVEs, the highest |
| *Affected hosts* | Section *Deadline*. Computed: hosts that are not fixed |
| *First seen* | The earliest finding; without findings, the day it was found |
| *Last seen* | Computed from the findings |
| *Fix by* | Computed, see below |
| *Earlier deadline* | A date set by hand. It counts only if it is before the computed one |
| *Fixed on* | Set to today when the status becomes *Fixed* and the field is empty |
| *Reason for a false positive* | |

A vulnerability record is not restricted by default. Restrict one like any other record if the hosts must not be seen by everybody who may read the register.

## Deadlines

The deadline is counted from *First seen* (or from when the record was made, see the settings):

| Rule | Default |
| --- | --- |
| Critical | 15 days |
| High | 30 days |
| Medium | 90 days |
| Low | 180 days |
| Listed by CISA as known exploited | at most 14 days |
| An affected asset is reachable from the internet | the days times 0.5, rounded up |

The days of the severity count, at most the days for known exploitation, and then the factor for the internet. An earlier deadline set by hand wins. *Fix by* is only recomputed while the vulnerability is open, so a fixed one keeps the deadline it was measured against.

These are defaults, not a standard. Set what your organisation commits to under *Settings*, *Risk and incidents*, card *Vulnerabilities*. There you also choose whom imported vulnerabilities belong to when no affected asset has an owner.

## Hosts and assets

The card *Affected hosts* on a vulnerability lists where it was found: host name, IP address, port, and what was seen. *Add host* adds one by hand. Each host is matched to an asset:

1. a Tenable asset referenced on an asset record (card *References*, *Tenable: Asset*),
2. the full host name, in the field *Host names* of an asset,
3. the short name (`web01` for `web01.corp.example`), if only one asset has it,
4. the IP address, in the field *IP addresses* of an asset.

Retired assets are not used. A matched asset is linked to the vulnerability with *affects*, so the asset shows up on the record and the vulnerability on the asset page (card *Vulnerabilities*). Fill in the section *Technical identifiers* of your assets (*Host names*, *IP addresses*, *Reachable from the internet*) for this to work. When you change them, all findings are matched again.

A host that matches no asset is an inventory gap (A.5.9). The tile *Hosts not in the asset register* on the register lists them, and *Create asset* puts one into the asset register with its name and address.

Hosts that a Tenable import brought, and findings kept below its threshold for records, are described under [Tenable](../admin/integrations.md#what-is-imported).

The hosts decide the status: when every host is fixed, the vulnerability becomes *Fixed*; when a host comes back, it becomes *Reopened*. Setting a vulnerability to *Fixed* by hand marks the hosts entered by hand as fixed too. Hosts from a scanner can only be changed by the scanner.

## Accepting the risk

*Risk accepted* cannot be set by hand. Request an [exception](./exceptions.md) and link the vulnerability with *exempts*. When the exception is approved, the vulnerability becomes *Risk accepted*; when the exception is revoked, expires or goes back to *Requested*, it becomes *Open* again, unless another approved exception still covers it.

A *False positive* needs a reason, or the gap check names it.

## Public vulnerability data

Three public sources add what is known about a CVE. An administrator switches them on under *Settings*, *Integrations*, card *Vulnerability data*, see [Integrations](../admin/integrations.md#vulnerability-data). All are off by default.

| Source | What it adds | How often |
| --- | --- | --- |
| NVD (NIST) | Description, CVSS score and vector, CWE, references | Per CVE when a record is made or changed, at most once a week, and for searches |
| CISA KEV | Whether the CVE is exploited in the wild, the CISA due date, use in ransomware | Once a day, one file |
| EPSS (FIRST) | The probability of exploitation in the next 30 days | Once a day, for the CVEs of open vulnerabilities |

The card *CVE details* on a vulnerability shows what is known, with a link to the NVD. Empty fields of the record (CVSS score, vector, description) are filled from the NVD; what you entered is kept.

*Look up a CVE* on the register searches the NVD: a CVE ID, or words such as `fortigate ssl vpn`. *Use* starts a new vulnerability with the CVE, its score, a severity from the score and the description. The same search is in the form *New vulnerability*, under *Fill in from a CVE*. Search results are not stored.

Only CVE IDs and search words leave the server, never host names, addresses or anything else about your organisation.

## Importing findings

*Import findings* on the register reads a CSV list, typically from a penetration test report. One line per finding and host:

| Column | Also accepted |
| --- | --- |
| `title` | `name`, `Titel`, `Schwachstelle` |
| `cve` | `cves`, `CVE` |
| `severity` | `risk`, `Schweregrad`, `Risiko`; words in English or German. Instead of it, `cvss` |
| `host` | `hostname`, `fqdn`, `Host` |
| `ip` | `ip address`, `IP-Adresse` |
| `port` | `443` or `443/tcp` |
| `description`, `solution`, `first seen` | `Beschreibung`, `Empfehlung`, `Gefunden am` |

Comma, semicolon and tab work as separators. Lines with the same title and CVEs become one vulnerability with several hosts. An open vulnerability with the same CVEs (without CVEs: the same title) gets the hosts added instead of a new record. Informational lines are left out.

The preview shows per line what will happen. Nothing is saved while a line has an error. The import is written to the audit log with its counts, not with the hosts.

## Gap check

| Gap | Severity |
| --- | --- |
| Not fixed by its deadline (critical or known exploited) | Serious |
| Not fixed by its deadline (other) | Medium |
| Listed by CISA as known exploited and still open | Serious |
| *Risk accepted* without an approved exception in force | Serious |
| *False positive* without a reason | Minor |
| No affected asset linked, and no host matches an asset | Minor |
| Scanner findings not seen for more than 30 days | Minor |
| The Tenable connection is on, and no import has gone through for three days (ISMS as a whole) | Medium |
| An asset with a protection need of 4 or 5 has open critical vulnerabilities | Serious |
| Hosts with open findings are not in the asset register (ISMS as a whole) | Minor |

## Figures and reports

- The register shows tiles above the list: open critical and high, past the deadline, known exploited, fixed in time in the last 90 days, and hosts not in the asset register. The dashboard has the card *Open vulnerabilities*.
- Ready-made figures for reports: *Open critical vulnerabilities*, *Vulnerabilities past their deadline*, *Vulnerabilities fixed in time* (of those fixed in the period) and *Median days to fix a vulnerability*.
- The chart data *Open records at the end of each month* shows how the open vulnerabilities developed, for example stacked by severity.
- The built-in report type *Vulnerability status*, and a page *Vulnerabilities* in the *Board report*. See [Reports](./reports.md).
- AI assistants can use `search_vulnerabilities`, `cve_lookup` and `vulnerability_summary`, see [MCP](../developers/mcp.md).
