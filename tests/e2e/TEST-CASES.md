# Hexigo CRM: end-to-end test cases

Generated from `tests/e2e/cases/*.mjs` by `npm run test:e2e`. Each case runs in a real browser against the Supabase project in `.env`.

## Sign-in

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| AUTH-01 | First visit shows the admin setup screen | 1. Open the CRM on an empty project | "Set up Hexigo CRM" form with name, email, password, confirm |
| AUTH-02 | Setup form validates input | 1. Press Create admin account with empty fields<br>2. Enter mismatching passwords | Clear error messages; nothing created |
| AUTH-03 | Create the first admin account | 1. Fill name, email, password twice<br>2. Create admin account | Signed in; CRM opens; settings and 23 starter templates created |
| AUTH-04 | Setup can't be run a second time | 1. Call the setup endpoint again | Refused (409); setup screen no longer offered |

## Team

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| AUTH-05 | Admin adds a Sales Rep in Settings → Users & roles | 1. Settings → Users & roles<br>2. Enter name, email, role Sales Rep<br>3. Invite | Dialog shows a temporary password; rep listed in the team |
| AUTH-06 | Admin adds a Manager | 1. Add a Manager (same form) | Manager created with a temporary password |

## Sign-in

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| AUTH-07 | Wrong password is rejected | 1. Sign in as the rep with a wrong password | "That email and password don't match" |
| AUTH-08 | Temporary password: no data until a new password is chosen | 1. Sign in with the temporary password | "Choose your password" screen; the database returns no records |
| AUTH-09 | Choose own password on first sign-in | 1. Enter a short password<br>2. Enter matching passwords<br>3. Save and continue | Short password refused; then CRM opens as Sales Rep |
| AUTH-10 | Change own password from the top bar | 1. Top bar → Password<br>2. Wrong current password<br>3. Correct current password | Wrong one refused; then "Password changed"; new password works |
| AUTH-11 | Forgot password panel | 1. Sign-in screen → Forgot password?<br>2. Send reset link with no email | Explains the reset link; asks for an email first |
| AUTH-12 | Session survives a page reload | 1. Reload the page while signed in | Still signed in, same user |

## Security

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| AUTH-13 | Signed-out visitors can't read anything | 1. Query the database and files without signing in | No records, no files, admin API refused |

## Accounts

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| ACC-01 | Create a account through the form | 1. Accounts → Create<br>2. Fill the required fields<br>3. Save | Saved to the database and shown in the list |
| ACC-02 | Accounts detail page | 1. Open the record | Detail page with overview, timeline and related lists |
| ACC-03 | Upload and open an attachment | 1. Account → Attachments → upload a file<br>2. Click the file | File stored privately; opens in a new tab through a signed link |

## Contacts

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| CON-01 | Create a contact through the form | 1. Contacts → Create<br>2. Fill the required fields<br>3. Save | Saved to the database and shown in the list |
| CON-02 | Contacts detail page | 1. Open the record | Detail page with overview, timeline and related lists |
| CON-03 | Edit a field in place on the detail page | 1. Contact detail → click a field value<br>2. Type a new value<br>3. Enter | Value saved; timeline records the change |

## Leads

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| LEAD-01 | Create a lead through the form | 1. Leads → Create<br>2. Fill the required fields<br>3. Save | Saved to the database and shown in the list |
| LEAD-02 | Required fields are enforced | 1. Leads → Create<br>2. Save without filling anything | Errors next to required fields; nothing saved |
| LEAD-03 | Duplicate warning | 1. Create a lead with the same email as an existing one | "This may already exist" warning before saving |
| LEAD-04 | Leads detail page | 1. Open the record | Detail page with overview, timeline and related lists |
| LEAD-05 | Add a note | 1. Lead detail → write a note → Add | Note saved and listed |
| LEAD-06 | Import leads from a CSV file | 1. Leads → Import<br>2. Choose a CSV with 2 rows<br>3. Import | Preview shows 2 new leads; both saved |
| LEAD-07 | Export leads to Excel | 1. Leads → Export | An .xlsx file downloads |
| LEAD-08 | Search finds a lead | 1. Type part of a lead name in the top search | Matching lead listed in results |
| LEAD-09 | Convert a lead | 1. Lead → Convert<br>2. Keep 'create deal' ticked<br>3. Convert | Contact, account and deal created; lead removed; notes move to the contact |
| LEAD-10 | Select and delete a lead | 1. Leads list → tick a row → Delete → confirm | Lead deleted |

## Deals

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| DEAL-01 | Create a deal through the form | 1. Deals → Create<br>2. Fill the required fields<br>3. Save | Saved to the database and shown in the list |
| DEAL-02 | Deals detail page | 1. Open the record | Detail page with overview, timeline and related lists |
| DEAL-03 | Move a deal along the stage bar | 1. Deal detail → click a later stage | Stage and probability updated |
| DEAL-04 | Kanban board | 1. Deals → Kanban view | A column per stage with deal cards |
| DEAL-05 | Close a deal as won | 1. Deal → Close deal → Closed Won → reason | Stage Closed Won; reason saved as a note |

## Products

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| PROD-01 | Create a product through the form | 1. Products → Create<br>2. Fill the required fields<br>3. Save | Saved to the database and shown in the list |
| PROD-02 | Products detail page | 1. Open the record | Detail page with overview, timeline and related lists |

## Campaigns

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| CAMP-01 | Create a campaign through the form | 1. Campaigns → Create<br>2. Fill the required fields<br>3. Save | Saved to the database and shown in the list |
| CAMP-02 | Campaigns detail page | 1. Open the record | Detail page with overview, timeline and related lists |

## Cases

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| CASE-01 | Create a case through the form | 1. Cases → Create<br>2. Fill the required fields<br>3. Save | Saved to the database and shown in the list |
| CASE-02 | Cases detail page | 1. Open the record | Detail page with overview, timeline and related lists |

## Quotes

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| QUO-01 | Create a quote with a product line | 1. Quotes → Create<br>2. Pick the account<br>3. Add a product line<br>4. Save | Quote saved with its line item and a total |
| QUO-02 | Quote preview | 1. Quote → Preview | Printable quote with company, items and total |
| QUO-03 | Convert a quote into an invoice | 1. Quote → Convert to Invoice → Save | Invoice created with the quote's items |

## Proformas

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| PRO-01 | Create a proforma | 1. Proformas → Create<br>2. Pick an account<br>3. Add a line<br>4. Save | Proforma saved |
| PRO-02 | Proforma without account or lead is refused | 1. Proformas → Create<br>2. Leave account and lead empty<br>3. Save | "Choose an account or a lead"; nothing saved |
| PRO-03 | Convert a proforma into an invoice | 1. Proforma → Convert to Invoice → Save | Invoice created; proforma marked Converted |

## Invoices

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| INV-01 | Create an invoice | 1. Invoices → Create<br>2. Pick the account<br>3. Add a line<br>4. Save | Invoice saved and numbered |
| INV-02 | Record a part payment | 1. Invoice → Record payment → amount 100 → Save | Payment listed; balance reduced; status Partially Paid |
| INV-03 | Mark an invoice as paid | 1. Invoice → Mark as paid | Balance paid off; status Paid |
| INV-04 | Invoice preview and PDF download | 1. Invoice → Preview<br>2. Invoice → Download PDF | Preview shows totals; a PDF file downloads |

## Activities

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| ACT-01 | Create a task | 1. Activities → Create task<br>2. Fill the required fields<br>3. Save | Saved and listed under Activities |
| ACT-02 | Complete a task | 1. Task → Complete | Status Completed |
| ACT-03 | Create a meeting | 1. Activities → Create meeting<br>2. Fill the required fields<br>3. Save | Saved and listed under Activities |
| ACT-04 | Log a call | 1. Activities → Create call<br>2. Fill the required fields<br>3. Save | Saved and listed under Activities |
| ACT-05 | Calendar view | 1. Activities → Calendar | Month grid with the meeting on its day |

## Home

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| HOME-01 | Dashboard shows the numbers | 1. Open Home | Greeting, KPI tiles, pipeline, tasks, meetings; Getting started list |

## Reports

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| REP-01 | Built-in report opens | 1. Reports → Pipeline by Stage | Chart/table of open deals by stage |
| REP-02 | Create and export a custom report | 1. Reports → Create Report → name → Save<br>2. Export | Report saved; export downloads a file |

## Forecasts

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| FC-01 | Set monthly sales targets | 1. Forecasts → Set targets → enter amounts → Save | Targets saved per person and month |

## Templates

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| TPL-01 | Create a message template | 1. Templates → New → name and text → Save | Template saved and listed |

## Automation

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| AUTO-01 | Create and switch off a workflow rule | 1. Automation → New rule → name → Save<br>2. Toggle it off | Rule saved; switching it off is saved |
| AUTO-02 | Round-robin assignment gives new leads an owner | 1. Automation → Assignment → Leads → Round robin with QA Rep only → Save<br>2. Create a lead with Auto-assign | New lead owned by QA Rep |
| AUTO-03 | Create a web form | 1. Automation → Web Forms → Create → Save | Web form saved; embed code available |

## Settings

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| SET-01 | Save company details | 1. Settings → Company → display name, GSTIN → Save settings | Saved; shown on the home screen |
| SET-02 | Upload a company logo | 1. Settings → Company → Logo → upload a PNG | Logo saved in settings |
| SET-03 | Add a sales pipeline | 1. Settings → Pipelines → New Pipeline → Save | Third pipeline saved |
| SET-04 | Add a custom field and see it in the form | 1. Settings → Custom fields → New → label → Save<br>2. Open a new lead form | Field saved and shown in the lead form |
| SET-05 | Change a teammate's role | 1. Settings → Users & roles → set QA Rep to Manager, then back | Role saved each time |
| SET-06 | Download a full backup | 1. Settings → Data → Backup | A .json backup downloads |

## Security

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| SEC-01 | A Sales Rep only sees their own records | 1. Read leads, accounts and deals as QA Rep | Only records owned by QA Rep come back |
| SEC-02 | A Sales Rep can't change or delete someone else's record | 1. As QA Rep, update and delete a lead owned by QA Admin | Both refused; the lead is unchanged |
| SEC-03 | A Sales Rep can't put a record in someone else's name | 1. Open a new lead form as QA Rep<br>2. As QA Rep, create a lead owned by QA Admin<br>3. As QA Rep, change the owner of their own lead | Form only offers the rep as owner; the database refuses both |
| SEC-04 | Only the Admin changes company settings | 1. As QA Rep, then as QA Manager, change the company name | Both refused; company name unchanged |
| SEC-05 | A Manager sees everyone's records but can't manage the team | 1. Read leads as QA Manager<br>2. Call the add-teammate API as QA Manager and QA Rep | All leads visible; team changes refused (403) |

## Live updates

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| SEC-06 | Changes appear on other screens without reloading | 1. Rep has Leads open<br>2. Admin gives the rep a new lead | Lead appears on the rep's screen within seconds |

## Team

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| SEC-07 | Admin resets a teammate's password | 1. Admin → Reset password for QA Rep<br>2. Rep signs in with the temporary password | Rep's open page loses access; temporary password asks for a new one |
| SEC-08 | Removing a teammate locks them out | 1. Admin adds an extra person<br>2. Admin removes them<br>3. They try to sign in | Removed person can't sign in; Admin can't remove themself |

## Sign-in

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| SEC-09 | Sign out | 1. Top bar → Sign out | Back on the sign-in screen; reload stays signed out |

## Security

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| SEC-10 | A Sales Rep can't open or delete other people's files | 1. As QA Rep: list files, open and delete the Admin's attachment<br>2. Upload, open and delete an own file<br>3. Upload an SVG | Admin's file invisible, can't be opened or deleted; own file works; SVG refused |
| SEC-11 | Sales Reps can't change shared data | 1. As QA Rep: change a product price, delete a campaign, edit the Admin's report, write to an unknown collection or another config document<br>2. Open Products as QA Rep | All refused; no Create button on Products; rep can still save an own report |
| SEC-12 | Notes only on records you can see | 1. As QA Rep: add a note to the Admin's lead, then to an own lead | First refused, second saved |
| SEC-13 | Script hidden in data stays harmless text | 1. Manager saves a workflow trigger and a stage % containing HTML<br>2. Rep saves an attachment whose link is a javascript: URL<br>3. Admin opens Automation, Settings → Pipelines, and clicks the attachment | Shown as text; no element or script injected; the link doesn't run |
| SEC-14 | Security headers and safe error messages | 1. Load the page and the API<br>2. Send a malformed request | CSP, framing, nosniff and referrer headers present; error has no internal details |
| SEC-15 | Document numbers stay unique; negative amounts refused | 1. As QA Rep, save an invoice that copies the Admin's invoice number<br>2. Save an invoice with a negative quantity | Rep's invoice gets the next free number; negative quantity refused |
| SEC-16 | Password changes are rate limited | 1. Call change-password 12 times in a minute | Later attempts get "Too many attempts" (429) |

## Responsive

| ID | Test case | Steps | Expected result |
|---|---|---|---|
| RESP-01 | Every screen fits at 320×640 | 1. Window 320×640<br>2. Open every menu item, a record page, a record form, the kanban board and the calendar | No sideways scrolling, nothing cut off, dialogs fit the window |
| RESP-02 | Every screen fits at 375×812 | 1. Window 375×812<br>2. Open every menu item, a record page, a record form, the kanban board and the calendar | No sideways scrolling, nothing cut off, dialogs fit the window |
| RESP-03 | Every screen fits at 414×896 | 1. Window 414×896<br>2. Open every menu item, a record page, a record form, the kanban board and the calendar | No sideways scrolling, nothing cut off, dialogs fit the window |
| RESP-04 | Every screen fits at 768×1024 | 1. Window 768×1024<br>2. Open every menu item, a record page, a record form, the kanban board and the calendar | No sideways scrolling, nothing cut off, dialogs fit the window |
| RESP-05 | Every screen fits at 1024×768 | 1. Window 1024×768<br>2. Open every menu item, a record page, a record form, the kanban board and the calendar | No sideways scrolling, nothing cut off, dialogs fit the window |
| RESP-06 | Every screen fits at 1366×900 | 1. Window 1366×900<br>2. Open every menu item, a record page, a record form, the kanban board and the calendar | No sideways scrolling, nothing cut off, dialogs fit the window |
| RESP-07 | Every screen fits at 1920×1080 | 1. Window 1920×1080<br>2. Open every menu item, a record page, a record form, the kanban board and the calendar | No sideways scrolling, nothing cut off, dialogs fit the window |
| RESP-08 | Every screen fits at 2560×1440 | 1. Window 2560×1440<br>2. Open every menu item, a record page, a record form, the kanban board and the calendar | No sideways scrolling, nothing cut off, dialogs fit the window |
