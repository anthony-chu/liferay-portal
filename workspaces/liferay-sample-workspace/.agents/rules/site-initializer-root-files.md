---

paths:
  - "**/site-initializer/*.json"

---

# Site Initializer Root Files

Part of `rules/site-initializer-format.md`, which holds the directory tree, the token substitution and the client extension descriptor.

## `resource-permissions.json`

A flat array of grants, applied by the `addOrUpdateResourcePermissions` handler. This is how an object becomes visible to Guest — required before an object backed Collection renders anything on a public page.

```json
[
	{
		"actionIds": [
			"VIEW"
		],
		"primKey": "0",
		"resourceName": "[$OBJECT_DEFINITION_CLASS_NAME:<Name>$]",
		"roleName": "Guest",
		"scope": "1"
	}
]
```

**`scope` is the trap.** It is a `ResourceConstants` integer, and the wrong value fails silently — the handler reports no error and grants nothing useful:

| `scope` | Constant | Grants |
| --- | --- | --- |
| `"1"` | `SCOPE_COMPANY` | The role may act on **all existing and future** entries of that resource. This is the one that makes a public listing work. |
| `"2"` | `SCOPE_GROUP` | The same, limited to the current site. |
| `"3"` | `SCOPE_GROUP_TEMPLATE` | Only the **default permissions applied to newly created** entries. Does nothing for entries that already exist. |
| `"4"` | `SCOPE_INDIVIDUAL` | One specific entry, named by `primKey`. Used by `page.json` permissions. |

Several portal initializers (seo-studio, ai-hub) use `"3"`, so copying from them without checking produces a grant that appears to apply and changes nothing. For scopes `1` and `2` the handler overwrites `primKey` with the company or group ID, so `"0"` is a fine placeholder.

The handler **warns rather than fails** on a bad `resourceName` or an unknown `roleName` — `No resource action found` / `No role found` in the log. A silent 2 ms run with no warning means the grant was applied as written; if behavior did not change, suspect `scope`.

**Two grants for the same role, resource and scope do not add up: the later one replaces the earlier one's actions.** A `VIEW` grant followed by a separate `DOWNLOAD_<FIELD>` grant for Guest on the same object left Guest with only the download action: entries answered `404` to Guest over REST, and Collections and display pages stopped showing them (measured on 2026.Q2.7). Put every action a role gets on a resource in one grant, and accept that one unknown action then skips that whole grant (see below), which is why it pays to check the actions a resource has first.

**It cannot revoke a grant.** An entry whose `actionIds` is empty is skipped with the same `No resource action found with name …` WARN, and the stored row stays: `ArrayUtil.containsAll` is `false` when its second array is empty (`ArrayUtil.java:800–803`), which the handler's check reads as an unknown action (`BundleSiteInitializer.java:3797–3810`). Measured on 2026.Q3.5 with two rows at the company level. `page.json`'s `permissions` differ: there an empty list deletes the row. Remove a `resource-permissions.json` grant some other way, for example in the Roles UI or from a module through `ResourcePermissionLocalService`.

## `roles.json` and `plo-entries.json`

- **`roles.json`**: each role's `name_i18n` and `description` must be **JSON objects keyed by locale** (`{"en_US": "..."}`). A plain string in either field rolls back the entire provisioning transaction.
  **On 2026.Q2.7 a role's `externalReferenceCode` is not set when the run creates it.** `_addOrUpdateRoles` creates with `addRole(null, …)` and passes the file's ERC only to `updateRole`, so a first fire leaves a generated ERC (a UUID based on the name) and the next fire sets the file's (read from 2026.Q2.7 source; measured on a fresh fire). Code that finds the role by ERC misses it until then: find it by ERC, else by name. A tree's `resource-permissions.json` is unaffected (it names roles by name).
- **`plo-entries.json`**: fragment i18n strings as `[{"key": "kebab-key", "value": "{\"en_US\": \"...\"}"}]` — note `value` is a *stringified* locale map. Fragments read them with `${languageUtil.get(locale, "kebab-key")}` in `index.html` (see `skills/scaffold-fragment/SKILL.md` for getting strings into JS). Keys are **scoped to the company** — identical text across fragments must share one key, and **exclude any key the portal's own `Language.properties` already defines** (a duplicate overrides the portal value across the instance). Changes take effect when the initializer fires again, but only a changed value refreshes the cache: `PLOEntryLocalServiceImpl` skips an unchanged one. **On a fresh build every label can render as its raw key with all rows present** (2026.Q2.7, measured): `PLOEntryModelListener` empties the override map in memory before the transaction commits, and the whole initializer run is one transaction with `setPLOEntries` in its first pass, so the window is the entire run (15 s measured). Any label lookup by another thread in that window caches a map without the new rows, and nothing clears it again. A deploy that changes no value writes nothing and is safe, which is why it usually "just works". **Clear it once after the run with an empty import**, which writes nothing: `POST /o/language/v1.0/messages/import?languageId=en_US` with an empty `.properties` file part (`curl --form "file=@/dev/null;filename=empty.properties"`, answers 204). `importPLOEntries` clears the map whether or not a value changed. That it cures a stale map is by source, not yet measured; the measured cure is one real change of any entry (`PUT /o/language/v1.0/messages`, then back).

## `site-navigation-menus.json` Format

A bare JSON array of menus. Each menu needs `externalReferenceCode`, `name`, `typeSite`, and a `menuItems` array. **`auto` is read on update only:** a menu the run creates gets `addSiteNavigationMenu(…, name, typeSite, …)`, which takes no `auto`, so it is stored `false` whatever the file says, and the **next** fire sets the file's value (`_addOrUpdateSiteNavigationMenu`, verified on 2026.Q3.5: a fresh build's two `"auto": true` menus read `auto_ = f` until the second run). Expect that difference between a fresh build and a second run; it appears only once:

```json
[
	{
		"auto": false,
		"externalReferenceCode": "EVENT_SITE_MAIN_MENU",
		"menuItems": [
			{
				"externalReferenceCode": "EVENT_SITE_NAV_HOME",
				"friendlyURL": "/home",
				"privateLayout": false,
				"type": "layout"
			}
		],
		"name": "Main Menu",
		"typeSite": 1
	}
]
```

`typeSite` is a `SiteNavigationConstants` integer: `1` primary, `2` secondary, `3` social.

Item `type` is `layout`, `node`, `url`, or `display-page`. Any other value, `asset-publisher` included, throws `InvalidSiteNavigationMenuItemTypeException` and rolls back the whole run (verified on 2026.Q3.8). A `layout` item is resolved by **friendly URL**, not by name or ID, and needs `privateLayout` alongside it. A `url` item takes `url` and `useNewTab`. A `display-page` item takes a `key` naming an entry the tree registers; without one it is skipped silently, with no log line (verified on 2026.Q3.8). Nest children by giving an item its own `menuItems` array.

**Custom labels come from `name_i18n`, a locale map — a bare `name` is ignored** (`BundleSiteInitializer._getNavigationMenuItemUnicodePropertiesWrapper`, verified 2026.Q3.1). To override a `layout` item's page title, set `"useCustomName": true` **and** `"name_i18n": {"en_US": "<label>"}`. A missing `name_i18n` logs `Missing "name_i18n" in {...}`, and the consequence depends on the type:

- `layout` item — **nonfatal**: the item is still created, labeled with the page's own name.
- `node` item — **fatal for the subtree**: the node **and every item nested under it** are silently skipped. A `node` needs **both** `name_i18n` and `title` (set them to the same string).

**Item `externalReferenceCode` must be unique per item, not per target page.** Items upsert by ERC, so two items pointing at the same page (e.g. a "Company" top item and an "About" child both targeting `/company`) must not share an ERC derived from the friendly URL — the second occurrence *updates the first item and moves it to a new parent* instead of creating a new one, corrupting the tree.

The handler creates and updates items but **never deletes** — items dropped from the file persist in the live menu. To rebuild a menu cleanly after restructuring it, delete the live menu first (`DELETE /o/headless-delivery/v1.0/navigation-menus/{id}`) and fire the initializer again; the handler recreates it from scratch by menu ERC.

The handler runs at the **end of** `addOrUpdateLayoutsContent`, so pages already exist by then. A friendly URL that does not match any page is skipped with a warning rather than failing the build:

```text
No layout found with friendly URL /whatever
```

That is a silent gap — the menu is created with fewer items than authored, and the site still provisions. Confirm the item count after provisioning:

```bash
curl \
	--silent \
	--url "http://localhost:${PORT}/o/headless-admin-site/v1.0/sites/<site-erc>/navigation-menus" \
	--user "test@liferay.com:test" \
	| jq '[.items[] | {name, items: (.navigationMenuItems | length)}]'
```

Note that the Classic theme's site navbar renders the **public page hierarchy** on its own, so non hidden pages appear in navigation whether or not this file exists. There is no key in `layout-set/*/metadata.json` that selects a named menu for the theme — the same limitation `rules/site-initializer-design.md` → "`layout-set/public/metadata.json`" describes.

Source: `_addOrUpdateSiteNavigationMenus` in `BundleSiteInitializer`.

## `user-accounts.json` and `accounts.json`

Verified against 2026.Q2.7 `BundleSiteInitializer` + headless-admin-user resource impls:

- **Created users are set Inactive.** `_addUserAccounts` unconditionally ends every user with `setStatus(UserAccount.Status.INACTIVE)` — they land hidden from Users and Organizations (which defaults to showing only active users) and cannot log in. Reactivate after init: `PATCH /o/headless-admin-user/v1.0/user-accounts/{id}` with `{"status": "Active"}` — the value **must match case exactly** (`"Active"`/`"Inactive"` per the enum; lowercase or numeric forms fail `400 "Unable to map JSON path: status"`, which misleadingly reads as unwritable).
- **Do NOT set `imageId` in `user-accounts.json`.** It triggers `updatePortrait` on the User just created (stale) in the same transaction → `StaleObjectStateException` that **aborts the entire site init**. Apply portraits over REST after initialization.
- **`accountBriefs[].roleBriefs` get wiped.** The initializer assigns the account roles, then its final status PATCH writes back a DTO without roles, which deletes the memberships and adds them again — memberships survive, account roles do not (0 `usergrouprole` rows after init). Grant them again after init: `POST /o/headless-admin-user/v1.0/accounts/{accountId}/account-roles/{accountRoleId}/user-accounts/{userId}` (204/409, idempotent).
- `roleBriefs` entries are role **names**, silently skipped if the role does not exist. `organizationBriefs`/`userGroupBriefs` match by `name`.
- **Password:** honored on create (`password` field); the initializer itself sets none. An admin can set one later via `PATCH /user-accounts/{id} {"password": "X"}` (no current password needed for another user; PATCHing the same value again returns `400 "password is invalid"` — treat as idempotent).
- **A siteInitializer that fires again on restart sets its users to Inactive again** (deactivating them again clobbers manual reactivation; fingerprint: an inactive user with a recent `lastLoginDate`). Run the reactivation script again after restarts, or keep users who sign in out of `user-accounts.json`.
- `accounts.json` parity: `customFields:[{name, customValue:{data}}]`, `parentAccountExternalReferenceCode` (hierarchy), `status: 5` deactivates, `postalAddresses` (give each a `type` — billing/shipping — or the account admin Addresses tab hides it), `defaultBillingAddressExternalReferenceCode`/`defaultShippingAddressExternalReferenceCode`.

## `commerce-channel.json` — The Site's Commerce Channel

Read from the tree root by the Commerce extender (`CommerceSiteInitializerImpl._addOrUpdateCommerceChannel`, reached through `addCPDefinitions`), with `commerce-channel.config.json` (group settings, and the site's allowed account types) and `….model-resource-permissions.json` beside it. Verified on 2026.Q3.5:

- **Only `Channel`'s own fields** (`headless-commerce-admin-channel`): `currencyCode`, `externalReferenceCode`, `name`, `type`, and the account ones. One unknown field, such as `priceDisplayType` or `discountsTargetNetPrice`, makes the handler log `ERROR … Unable to transform commerce channel from JSON` and create nothing; the run goes on.
- `siteGroupId` is set to the site, and the channel is **upserted by `siteGroupId`**. The ERC is kept. A create gets `pricedisplaytype` `tax-excluded` and `discountstargetnetprice` true.
- **Every later fire `PUT`s it** (`mvccversion` and `modifieddate` move), and `putChannel` passes `null` and `false` for those two, so after the second run they are empty and `false`, and no tree can keep them. `putChannelByExternalReferenceCode` does the same; only `patchChannel` keeps them.
- It also runs `checkCommerceAccountRoles` and imports the default currencies and measurement units, which an instance that already has them keeps.
- **Deleting the site leaves the channel**, detached (`sitegroupid` 0) with its own group; delete it on its own (`DELETE /o/headless-commerce-admin-channel/v1.0/channels/{id}`).
- With it, the Commerce account selector fragment shows an account instead of "This site does not have a channel", and `Liferay.CommerceContext.account` is the user's current account (each user's `LIFERAY_SHARED_CURRENT_ACCOUNT_ENTRY_ID#<group>` portal preference; before a user chose one, every user measured got the first of their accounts by name).

## `site-settings.json` — OSGi Configs Scoped at the Group Level

`_addSiteSettings` reads a JSON array of `{"pid": "...", "properties": {...}}` and calls `ConfigurationProvider.saveGroupConfiguration` with the current site's IDs injected automatically — the initializer's own way to ship an OSGi config scoped at the group level without hardcoding companyId/groupId. Applies again, idempotently, on each redeploy. Example — redirect unauthenticated visitors to the Sign In page: pid `com.liferay.login.web.internal.configuration.AuthLoginConfiguration`, properties `{"promptEnabled": true}` (the page must also not be viewable by Guest for the redirect to fire). OSGi configs that apply across the company still belong in `configs/<env>/osgi/configs/*.config`.

**Every property is passed as one string** (`propertiesJSONObject.getString(key)`, 2026.Q2.7): a boolean or a number arrives as `"true"`/`"5"` and parses, but an array cannot be expressed. A JSON array arrives as its text, and a configuration whose model listener casts the property to `String[]` (redirect patterns, `RedirectPatternConfigurationModelListener`) would throw inside the run. Save group configurations with array values from a module instead (`skills/manage-pages/SKILL.md` → "Redirects").