# Security policy

This page says how to report a vulnerability in Stellwerk and what happens with a report. What Stellwerk does to protect an instance, and what is left to the operator, is described in the documentation under [Security](docs/install/security.md).

## Supported versions

Fixes go into the newest release. Older versions do not get fixes of their own: to get a fix, upgrade to the newest release, see [Upgrading](docs/install/upgrading.md).

## Reporting a vulnerability

Do not open a public issue or pull request for a vulnerability. Report it through the private vulnerability reporting of GitHub:

1. Open the [Security tab](https://github.com/eliasthecactus/stellwerk/security) of the repository.
2. Choose *Report a vulnerability*. The direct link is <https://github.com/eliasthecactus/stellwerk/security/advisories/new>.

Only you and the maintainers of the repository see the report.

A report is quickest to act on when it says:

- the version of Stellwerk (`/readyz` shows it, or the tag of the image),
- what an attacker needs: no account, an account, or a certain permission,
- the steps to reproduce it, with the requests if you have them,
- what the attacker gains.

This covers the code in this repository and the image `ghcr.io/eliasthecactus/stellwerk`. A finding of a scanner in a dependency is welcome when you can show how it affects Stellwerk. A question about hardening that is not a vulnerability can go into a normal issue.

## What to expect

- An answer in the report within a week as a rule: either the confirmation that it is a vulnerability, or questions.
- The fix is worked out in private, in the report itself.
- The fix is published as a new release. With it, the report is published as a security advisory that names the affected versions and the fixed version, and you as the reporter if you want that.
- Please keep the details to yourself until the release with the fix is out.
- There is no bug bounty.

These are goals, not guarantees.

## Checking a release

Release images are signed. How to verify the signature is described under [Verifying the image](docs/install/security.md#verifying-the-image).
