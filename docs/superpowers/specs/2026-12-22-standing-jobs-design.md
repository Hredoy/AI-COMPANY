# Standing jobs and direct tools (approved 2026-12-22)

## Intent
Emon wants to give Payel an instruction by voice or text and have the work done, on a schedule or until
stopped, also while away. For Emon's own use. Guard rail set by Emon: it never passes on passwords,
access details or anything confidential.

## Guard rails (enforced by what Payel can reach, not by asking the model to behave)
1. Payel works only in project folders Emon adds to an allow list. Nothing else is readable.
2. In a job container, `.env*`, key and certificate files, `auth.json` and credential stores are not mounted.
3. Everything sent to a model is scanned for keys, tokens, private keys and passwords; a hit stops the step
   and tells Emon. Scanning can miss things; rules 1 and 2 are the real protection.
4. Job containers have no network except the model call, which is made outside the container.
5. No screenshots of password managers, banking or payment windows, or windows not on the app allow list.
6. Jobs never send, publish, push, pay, delete, change accounts or touch production. Those wait for a click.
7. Stop button, voice "Payel stop", kill switch and a daily run limit per job.

What this cannot do: code and text in an allowed folder, and screenshots of allowed windows, go to OpenAI.
Do not add an employer's or a client's confidential project unless they permit that.

## Parts
- Direct tools: open a project in PhpStorm, open a terminal in a folder, open apps and sites, run a command,
  read and write files. Screen control only when no direct tool fits.
- Standing jobs: instruction, folder, schedule or "until stopped", daily limit, report.
- Job container: full freedom inside a copy of the folder on a separate git branch. Emon reviews and merges.
- Waiting list: the actions in rule 6.

## Approaches
| Approach | Trade-off |
|---|---|
| Direct tools plus screen control, contained jobs | Recommended: fast, hands-free, mistakes stay on a branch |
| Better screen control only | Works with anything, slow, hard to guard |
| Unrestricted on the whole PC | Rejected: conflicts with the guard rail above |

## Limits
The PC must be on and awake. Screen control does not work while it is locked.

## Build order
1. Allow list, secret scanner, job container. Prove a planted secret and `.env` cannot get out.
2. Direct tools and voice commands.
3. Standing jobs and report, starting with one real job Emon names.
4. Waiting list.

## Built so far
Step 1: `helper/jobs.py` (allow list in `helper/allowed-folders.txt`, secret filter, job container).
`python helper\jobs.py --selftest` proves a planted secret does not reach the job or its output.
Nothing calls it yet: no voice command or job runs through it.
