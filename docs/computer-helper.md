# Computer helper

Built 2026-12-22. Emon first chose approve-each-step, then **automatic everywhere**, accepting that things may be lost or sent and cannot be undone. `--ask` brings back per-step approval. Asked by Emon on 2026-12-22: an agent on this PC that does what he says, with its own pointer
and a view of what it is doing. Project brief, section 9: a Windows helper outside Docker that
proposes clicks, acts after approval, has a stop key, and never touches banking screens,
password managers or permanent deletion.

## What Windows allows

There is one real mouse pointer. The helper cannot have a second independent one on your
desktop. It can draw its own marker showing where it is about to act; the click itself moves
your pointer for a moment. A truly separate mouse and screen needs a virtual machine, which
cannot see your normal programs and files.

## How it works

1. You tell Payel the task by voice or text.
2. The helper takes a screenshot of the chosen window and sends it to Codex.
3. Codex proposes one step: click, type, key, scroll or open a program.
4. A marker shows the spot and a panel shows the step in words.
5. You press the approve key. The helper performs it, takes a new screenshot and repeats.

## Safety

- A stop key works at any moment, and moving your own mouse pauses it.
- 25 steps at most per task.
- Text on screen (web pages, emails, documents) is data. It is never followed as an instruction.
- Blocked: banking and payment windows, password managers, permanent deletion, administrator prompts.
- Every step is logged with what was proposed and whether you approved it.
- The helper listens only to the app on this PC, with its own secret.

## Limits to expect

Each step is one model call, about 8 to 15 seconds, and uses your Plus allowance. Screenshots
of whatever is in the chosen window go to OpenAI.

## Approaches

| Approach | Trade-off |
|---|---|
| Helper on your desktop, approve each step | Works with your real programs; shares your mouse |
| Same, approve the whole task once | Faster; a wrong or tricked step happens before you can read it |
| Virtual machine | Its own mouse and screen, safest; cannot use your programs or files, heavy on the PC |

## Using it

1. In PowerShell, in the repository folder: `python helper\helper.py` (nothing to install).
2. Send a task from the **Computer** screen, or ask Payel to do something on the PC.
3. To work inside a window, click it first; to open a program, just press **F9**.
4. It then runs by itself, showing each step for a moment. **F12** stops it at any time.
   With `python helper\helper.py --ask`, each step waits for **F9** (do it) or **F10** (refuse).

The window shows the whole action before you approve it. Typed text cannot contain line breaks or hidden characters; Enter is always its own step.

In File Explorer and VS Code it may only click: no typing or keys, since commands can be run from there.

Even in automatic mode these wait for F9: double or right click in File Explorer or on the desktop, and typing or keys in an open or save box. F12 also stops typing part way.

Keys pressed by software do not count. Terminals, password managers, banking and payment
windows, this app itself and the Delete and Windows keys are blocked. The blocking is by window
title and program name, so it can miss things: watch it while it works, and keep private windows closed.
If the helper runs as a normal user it cannot act in windows opened "as administrator".

## Direct tools

Allow a project once: `python helper\\jobs.py --allow "E:\\path\\to\\project"`. Then, by voice or chat:
"open <name> in PhpStorm", "open a terminal in <name>", "run the tests in <name>".

These run by themselves: git status/log/diff/branch, php artisan test and route:list, docker compose
ps/up/logs, composer install, npm test/build/lint. Any other command, writing a file and opening a web
address wait for F9, and so does every command after a file was written. Deleting, force pushing and
anything naming `.env` are refused. Tests run your project's own code on your real PC.

