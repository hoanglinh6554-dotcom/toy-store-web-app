# Toy Shop

An Express application sharing a single SQL Server database for both the storefront and the admin portal. The admin portal includes staff, products, categories, purchasing, inventory, suppliers, customers, promotions, orders, and reports.

## Running on Windows

Open the root directory in VS Code and select **Terminal → New Terminal**. Requires Node.js 22.15 or later and SQL Server 2017 or later with compatibility level 130 or higher.

If `.env`, the database, and an admin account are already configured, simply run `npm.cmd start`. For first-time setup, run:

```powershell
npm.cmd ci
Copy-Item .env.example .env
```

Open `.env` and fill in your SQL Server connection details:

- **Windows Authentication**: Set `DB_TRUSTED_CONNECTION=true`, for example `DB_SERVER=.\SQLEXPRESS`. Set `DB_ODBC_DRIVER` to the installed driver name, then run `npm.cmd install --no-save msnodesqlv8`.
- **SQL Authentication**: Set `DB_TRUSTED_CONNECTION=false`. Fill in `DB_SERVER`, `DB_PORT`, `DB_USER`, and `DB_PASSWORD`.

If the application and SQL Server Express are running on the same Windows machine and connecting to `.\SQLEXPRESS` fails, try `DB_SERVER=lpc:.\SQLEXPRESS` to use Shared Memory.

Set `SESSION_SECRET` and `JWT_SECRET` to two different random values. If you want to display bank transfer instructions, also fill in `BANK_NAME`, `BANK_ACCOUNT`, and `BANK_HOLDER`. Then run:

```powershell
npm.cmd run db:init
npm.cmd run create-admin -- admin 'Admin' 'YourOwnPassword2026'
npm.cmd start
```

Replace the example password with your own password of at least eight characters, containing both letters and numbers. `db:init` creates the database specified by `DB_NAME` if needed, then loads the schema, seed data, migrations, and report views. If an existing database has its own schema using `ProductID`, choose a different `DB_NAME`.

- **Storefront** → [localhost:3000](http://localhost:3000)
- **Admin Portal** → [localhost:3000/admin](http://localhost:3000/admin)

To test purchasing on a fresh database, add a supplier in the admin portal before creating a purchase receipt.

## Structure

- `src/` contains the Express application, routes, business logic, and templates.
- `public/` contains static pages and assets for the storefront and admin portal.
- `database/` contains the schema and migrations. `scripts/` contains commands for initializing data and creating admin accounts.
- `uploads/` contains uploaded product images. The application creates this directory as needed.
- `tests/` contains automated tests.

## Testing

Run `npm.cmd test` from the root directory. Tests that write data to SQL Server require dedicated test databases and their corresponding opt-in environment variables.

| Flow | `DB_NAME` Prefix | Opt-in Variable |
| --- | --- | --- |
| End-to-end from categories, purchasing, and ordering to returns and reports | `ToyShop_Integration_Verify_` | `TOYSHOP_RUN_SQL_TEST=1` |
| Purchase receipt resubmission | `ToyShop_Integration_Verify_Receipt_` | `TOYSHOP_RUN_RECEIPT_SQL_TEST=1` |
| Supplier, customer, and promotion form resubmission | `ToyShop_Integration_Verify_Create_` | `TOYSHOP_RUN_MEMBER_B_CREATE_SQL_TEST=1` |

Initialize the test database with `npm.cmd run db:init`, enable one corresponding variable, and run `npm.cmd run test:integration`.

The service-level inventory and loyalty points test suite in `tests/node/operationsSql.test.js` uses a dedicated test database whose name starts with `ToyShop_MemberB_Test_` and a marker table `dbo.MemberBTestDatabaseMarker`. Enable `MEMBER_B_RUN_SQL_TESTS=1` and fill in the `MEMBER_B_TEST_DB_*` variables as required in the test file.
