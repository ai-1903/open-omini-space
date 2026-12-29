# Omini App CLI

Run with Node.js 24 or later. The CLI has no runtime package dependencies.

```sh
node packages/omini-app-cli/src/cli.ts init ./sample
node packages/omini-app-cli/src/cli.ts keygen ./sample-keys
node packages/omini-app-cli/src/cli.ts pack ./sample --out ./sample.omniapp --key ./sample-keys/private.pkcs8
node packages/omini-app-cli/src/cli.ts verify ./sample.omniapp --key ./sample-keys/public.key
```

Build the installable CLI from the repository root with `pnpm exec tsc -p packages/omini-app-cli/tsconfig.json --noEmit false --outDir packages/omini-app-cli/dist`. The package executable uses the emitted JavaScript.

Replace the scaffold App ID before distribution. Use new paths for the scaffold, key directory, and archive. Keep the key directory outside the App directory so the secret stays out of the archive. The private key uses binary PKCS#8 DER. The public key uses base64url-encoded SPKI DER.

The scaffold uses the sideload tier. Developer, trust-domain, and store releases also need the applicable certificates and signatures for Manager installation. The CLI verifies a developer signature against the supplied public key. Manager applies installation trust policy separately.
