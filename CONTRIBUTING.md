# Contributing to OpenCapsule

Thank you for helping. OpenCapsule is a hobby project: changes, test reports and answers to other people's
questions are all welcome.

## Before you start

- **Build it yourself.** There are no ready-made images. Every change is built from source (`docs/BUILD.md`).
- **Test on your own box, at your own risk.** Flashing can damage a device. Keep your own backup of the
  original flash (`docs/FLASHING.md`, step 4) and never use another unit's backup.
- **No Apple firmware or code.** Never add Apple firmware, files, dumps or copied text to the repository.
- **No personal data.** Remove serial numbers, MAC addresses, passwords, keys and home network details from
  logs, screenshots and photos before you post them.

## Reporting a problem

1. Search the issues and Discussions first; your problem may be known (also see `docs/TROUBLESHOOTING.md`).
2. Open an issue with the **Bug report** form. Include:
   - the board number (printed on the board, for example 820-3403-C);
   - the OpenWrt version and the OpenCapsule build (`cat /etc/opencapsule_build` on the box);
   - what you did, what you expected and what happened;
   - logs (`logread` on the box), with serials and MAC addresses removed.
3. Questions ("how do I…") belong in Discussions, not in issues.

## Sending a change

1. Fork the repository and create a branch for one change.
2. Keep the change small and focused. Follow the style of the files around it.
3. Build it (`docs/BUILD.md`) and check that every build check says `yes` and the build ends with `make rc=0`.
4. Test it on your own box. Write in the pull request what you tested and on which board.
5. For user-facing text: plain, short sentences; the product is called **OpenCapsule**. Apple product names
   are used only to describe compatible hardware.
6. Open a pull request with the template. By sending a change you agree that it is published under the
   project's licence (`LICENSE`).

## Other ways to help

- Answer questions in Discussions.
- Share your setup in **Show your box**.
- Improve the guides: clearer steps, missing details, fixes.
- Report a board variant that is not 820-3403-C (label **board-variant**).
