# devsale program

Anchor 1.2.0. The build contract is `.ai/SPEC.md` § Program; the measured pump.fun and Streamflow behaviour it relies on is `.ai/RESEARCH.md`.

## Test build

```sh
pnpm test:devsale
```

This builds with `--features placeholder-fee-recipient`. That feature exists only so the tests can run with the placeholder `FEE_RECIPIENT`. Without it, the crate refuses to compile while `FEE_RECIPIENT` is still the placeholder. `tests/devsale-build.test.ts` checks that refusal.

## Deploy steps

Signing, deploying and publishing on a public network need the founder's explicit approval for that one job.

1. **Check the fee address.** `FEE_RECIPIENT` in `src/constants.rs` is nova's wallet `6YX6sioVvZ3ZMB143VY98hRFT4kjNUv9Uh2S7S8X3Riy`. Leave the placeholder string inside the compile check as it is.
2. **Use your own program keypair.**
   - Put it at `target/deploy/devsale-keypair.json`. Never commit it: `target/` is gitignored.
   - Run `anchor keys sync`. This writes its pubkey into `declare_id!` in `src/lib.rs` and into `Anchor.toml`.
   - Run `anchor keys list` to check the result.
3. **Make a verifiable build.**
   - Run `anchor build --verifiable --arch v3` with Docker running. Mainnet accepts only SBPF v3 deployments (SIMD-0500 disabled v0, v1 and v2 deployment). Pass no `--features`, so the placeholder check applies.
   - The artifact is `target/verifiable/devsale.so`, and the IDL is `target/idl/devsale.json`.
   - Copy the IDL and its types into `idl/` and commit them: `cp target/idl/devsale.json idl/ && cp target/types/devsale.ts idl/`. Then tell the web and server lanes that the program address and `FEE_RECIPIENT` changed.
   - Commit the source as well, because verification builds from a commit.
4. **Deploy.**
   - Run `solana program deploy target/verifiable/devsale.so --program-id target/deploy/devsale-keypair.json`.
   - The upgrade authority stays with the deploy wallet for now. To hand it on later: `solana program set-upgrade-authority <PROGRAM_ID> --new-upgrade-authority <NEW_AUTHORITY> --skip-new-upgrade-authority-signer-check`.
5. **Verify.**
   - Run `anchor verify <PROGRAM_ID> --repo-url <PUBLIC_REPO_URL> --commit-hash <COMMIT>` from this directory. It wraps `solana-verify`.
   - The on-chain hash must match the verifiable build.
6. **Publish the IDL.** Run `anchor idl init --filepath target/idl/devsale.json <PROGRAM_ID>`. For later versions, use `anchor idl upgrade`.
