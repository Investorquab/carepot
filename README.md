# Carepot

The full README comes with the submission. Two notes until then:

- Mama's screens can be shown in Nigerian Pidgin and Yoruba. These translations were written without a native speaker and still need one to review them.
- Lost-phone recovery: any two siblings' helper keys can put a new phone's passkey on a family member's account. Tested on testnet with `pnpm --filter @carepot/web e2e:recovery` (real passkeys in a browser) and `pnpm --filter @carepot/web recovery:proof` (the account rules on their own).
