# Security policy

## Reporting a security problem

Please report security problems **privately**, not in public issues or Discussions.

- Use GitHub's **"Report a vulnerability"** button on the repository's **Security** tab (private
  vulnerability reporting).
- Describe the problem, the affected build, and how to reproduce it. Do not include your own passwords, keys,
  serial numbers or MAC addresses.

You get an answer on a best-effort basis; this is a hobby project. Once a fix exists, the problem is
described publicly together with the fix.

## Scope

- In scope: the OpenCapsule firmware additions in `firmware/` (web admin, services, sign-in, update
  signature check, Samba settings) and the Windows app in `windows/`.
- Problems in OpenWrt itself or in its packages: please report them to the OpenWrt project as well.

## Supported versions

Only the newest state of the `main` branch is supported. Build from it (`docs/BUILD.md`).
