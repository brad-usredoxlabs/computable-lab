# Assign the first lab administrator

The server operator chooses a named account for lab-wide administration. Selecting a user in the switcher alone cannot grant this role.

1. Before opening a new installation to users, set a password for the installation account. With the backend stopped, run `CONFIG_PATH=/absolute/path/to/config.yaml npm run bootstrap-admin -w server` from the checkout in a private terminal on the server. Use the same configuration and OS account as the service. **This recovery command replaces the local-admin password and revokes all sessions.** Skip this step if local-admin already has a password.
2. Start the backend. Use the account menu to sign in as `local-admin`. The intended administrator needs an active personal CL account with a password. Create the personal account if necessary and have its owner set a password.
3. In **Settings**, choose the personal account under **Choose the first lab administrator**. Check its user ID and select **Assign lab administrator**. Sign out of local-admin and sign in with the personal account.
4. Confirm the lab-wide admin role under **My access**. For email intake, open **Settings → Connectors → Google Mail**.

CL writes the assignment through the normal record API as a Git-backed role grant. An administrator scoped to a single lifecycle does not complete setup. Once an active personal account has the lab-wide role, the first-run panel disappears. Subsequent changes go through normal role management.
