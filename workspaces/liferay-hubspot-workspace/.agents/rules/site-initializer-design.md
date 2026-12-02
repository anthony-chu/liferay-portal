---

paths:
  - "**/site-initializer/layout-page-templates/master-pages/**"
  - "**/site-initializer/layout-set/**"
  - "**/site-initializer/style-books/**"

---

# Site Initializer Design

Part of `rules/site-initializer-format.md`, which holds the directory tree, the token substitution and the client extension descriptor.

## Master Pages

A master page lives under `layout-page-templates/master-pages/<master-name>` with two files: `master-page.json` (just `{"name": "<Display Name>"}`) and `page-definition.json`.

> **The master's key is derived from its `name`, NOT its directory name.** The importer lowercases the `master-page.json` `name` and replaces spaces with dashes (`LayoutPageTemplateEntryLocalServiceImpl._generateLayoutPageTemplateEntryKey`). So `"name": "Site Master"` → key `site-master`, regardless of the `<master-name>` folder. A `settings.masterPage.key` that points at the folder name instead of the normalized name resolves to nothing and the importer **silently leaves the page with no master** on provision. Name the folder to match the normalized name (`site-master`) so the tree documents itself. (Note: **style books are the opposite** — their key IS the directory name, per `StyleBookEntryZipProcessorImpl._getKey`.)

> **Renaming a master that already exists, even by case only, is not an upsert.** The importer finds an existing master by its exact name (`fetchLayoutPageTemplateEntry(groupId, collectionId, name, MASTER_LAYOUT)`, a `name = ?` match), so a later run with `"name": "Site Master"` over a live `"site master"` **adds a second master** whose generated key is `site-master-0` (the key is taken), while every page keeps the old one. A rename through the service regenerates the key the same way, because the generator skips keys in use, the master's own included. To rename live masters and keep their key, rename each twice over `PATCH /o/headless-admin-site/v1.0/sites/{siteERC}/master-pages/{masterERC}` with only `{"name": …}`: first to a temporary name (which frees the key), then to the new name (which takes it back); then fire the initializer again. A body with only a name leaves the master's layout content alone (no `pageSpecifications`, so `LayoutUtil.updateContentLayout` updates metadata only), and pages keep rendering, since on 2026.Q2.7 a page stores its master by ERC (`layout.masterlpteerc`), which a rename does not change. Verified on 2026.Q2.7.

The master `page-definition.json` holds the persistent header/footer fragments plus a **DropZone** marking where each page's own content is injected. The DropZone must carry a `definition.fragmentSettings` block — a bare `{"type": "DropZone"}` does not render. Use the numeric `version` `1.1`:

```json
{
	"pageElement": {
		"pageElements": [
			{
				"definition": {
					"fragment": {
						"key": "<header-fragment-name>",
						"siteKey": "[$GROUP_KEY$]"
					}
				},
				"type": "Fragment"
			},
			{
				"definition": {
					"fragmentSettings": {
						"unallowedFragments": [
						]
					}
				},
				"type": "DropZone"
			}
		],
		"type": "Root"
	},
	"version": 1.1
}
```

### Binding Design to the Master via `settings`

The master `page-definition.json` also carries a top level `settings` block (a sibling of `pageElement`) that wires the site's design onto every page the master wraps. This is the **portable way to apply a `themeCSS` CET, a style book, and global CSS/JS from the initializer tree** — `layout-set/public/metadata.json` has **no** key for a client extension, so a `themeCSS` CET is never applied there:

```json
{
	"pageElement": {
		"pageElements": [
		],
		"type": "Root"
	},
	"settings": {
		"globalCSSClientExtensions": [
			{
				"clientExtensionConfig": {
					"loadType": "default",
					"scriptLocation": "head"
				},
				"externalReferenceCode": "LXC:<config-erc>",
				"name": "<CET Name>"
			}
		],
		"styleBook": {
			"key": "<style-book-key>",
			"name": "<Style Book Name>"
		},
		"themeCSSClientExtension": {
			"externalReferenceCode": "LXC:<config-erc>",
			"name": "<CET Name>"
		},
		"themeName": "Classic",
		"themeSettings": {
			"lfr-theme:regular:show-footer": "false",
			"lfr-theme:regular:show-header": "false"
		}
	},
	"version": 1.1
}
```

- **`themeSettings` switches the stock theme chrome on a master that binds a `themeCSS` CET.** Keep `themeName: "Classic"` beside it. The layout set's own `lfr-theme:regular:show-header` and `show-footer` stop applying once the master binds a theme CET, so without these keys Classic's header and footer render around the master's own (see "`layout-set/public/metadata.json`" below; verified on 2026.Q3.8).
- The CET external reference code is **`"LXC:" + <config-erc>`** (`CETConfigurationFactory._getExternalReferenceCode`) — a CET whose config ERC is `my-theme-css` is referenced as `"LXC:my-theme-css"`.
- **Give every `globalCSSClientExtensions` / `globalJSClientExtensions` entry a `clientExtensionConfig`.** Without it, a globalCSS entry still loads, but a globalJS entry renders **no** `<script>`, with no error and no log line, and the binding reads back fine (verified 2026.Q3.2). On that tag bound to the master, the CET's `scriptElementAttributes` (`defer`) did not appear either.
- **These `settings` keys work on a master only.** On a page's own `layouts/*/page-definition.json`, `settings.globalJSClientExtensions` is ignored without error. Bind a CET to a single page with a live PUT of the whole page instead (`skills/manage-pages/SKILL.md`).
- The resolver at render time (`ClientExtensionsServicePreAction`) walks **layout → master layout → layout set**, so a single bind on the master cascades to every page that uses it.
- Because this changes the master's page composition, it takes effect only when the **initializer fires again** (clean redeploy; delete + redeploy as the fallback). A bare `themeCSS` CET redeploy updates the served CSS of a CET that is already bound but never creates the binding.
- **Race on deploy order:** the `themeCSS` CET must already be registered when the initializer imports the master. If it is not, the importer logs `No CET found for LXC:<config-erc>` and silently skips the binding — pages across the site fall back to the base theme. Fix by retriggering the initializer (clean + redeploy) after the CET is up.

A page selects its master through its **own** `page-definition.json`, in a top level `settings.masterPage.key` — the only selector that works. A `masterPage` key beside `pageElement` (some shipped examples carry both) is inert on its own: the page imports without error and renders without the master (verified 2026.Q3.2). The value is the master's **key made from its normalized name** (lowercased, spaces→dashes — e.g. `site-master` for name `"Site Master"`), not the folder name:

```json
{
	"pageElement": {
		"pageElements": [
		],
		"type": "Root"
	},
	"settings": {
		"masterPage": {
			"key": "<normalized-master-name>"
		}
	},
	"version": 1.1
}
```

That covers the tree's pages only. The tree cannot mark a master as the site's default: an extra key in `master-page.json` makes the importer drop the master page. Mark it over REST after each provision (`skills/theme-and-design/SKILL.md` → "Mark It as the Site Default"). A page created over REST still gets no master, even with one marked as the default (verified on 2026.Q3.8), so set the master in that page's own specifications. Pages created in the UI were not tested.

Three consequences, verified on 2026.Q2.7 (the first two again on 2026.Q3.8):

- **A key naming no master on that site is ignored without a warning:** the page imports with no master, as if it had no key.
- **Removing the key does not unbind a page that already has a master.** A later run whose page definition had no `settings.masterPage.key` left the page bound to the master an earlier import gave it. The file and the live page then disagree until the site is rebuilt; set the master you want explicitly rather than by omission.
- **A page definition shared across projects (a reusable asset linked into several trees) must name no consuming project's master.** That would tie the generic asset to one project and carry the project's name into every later use. Leave the key out of the shared file and bind the master per site after the import: a PUT of the whole page with `settings.masterPageItemExternalReference` on both specifications (`skills/manage-pages/SKILL.md`). By the point above, later imports keep that binding, so it is needed on a new site and after a rebuild; compare first.

## `layout-set/public/metadata.json`

Controls theme assignment and theme settings for the public (nonprivate) layout set. The theme is named by its **display name**, in `themeName`:

```json
{
	"settings": {
		"lfr-theme:regular:show-footer": false,
		"lfr-theme:regular:show-header": false,
		"lfr-theme:regular:show-header-search": false
	},
	"themeName": "Classic"
}
```

**`themeName` is the only theme key read.** `_updateLayoutSet` passes it to `_getThemeId`, which looks the theme up by `Theme.getName()` among the company's themes. `themeId` and `colorSchemeId` are never read: the color scheme stays the layout set's, and a `themeId` alone, or a `themeName` matching no deployed theme, sets the theme to blank, which renders the portal default, Classic. So an old `"themeId": "classic_WAR_classictheme"` appears to work only because Classic is the default (`BundleSiteInitializer`, 2026.Q3.5 source). Beside `metadata.json`, the same directory may hold `css.css` (the layout set's CSS), `js.js` (stored as the `javascript` setting) and `logo.png` (the site logo).

**Dialect is not shipped on 2026.Q3.5.** Its module is still in the source (`frontend-theme-dialect`), but without the `.lfrbuild-portal` marker, so the bundle has no `dialect-theme.war` and `/o/dialect-theme/css/main.css` answers `404`. A tree from an older demo that names `"Dialect"` (here, in each page definition's `settings.themeName`, or a style book's `themeId: dialect_WAR_dialecttheme`) silently falls back: the layout set to the default theme, each page and master to an inherited (null) `themeId`, which also stops the master's `settings.css` from rendering (see `rules/site-initializer-pages.md` → "`page-definition.json` Format"). Dialect's style book tokens and its CSS variables (`--color-brand-primary`, `--color-neutral-*`, …) mostly have no Classic name, so moving to Classic means mapping them again. Mapping the style book again is not the whole move: Dialect's own defaults (a 16px type scale, rounder corners, 48 px buttons and inputs, its card and label sizes) are in no style book and do not come along; `skills/theme-and-design/SKILL.md` → "The Old Theme's Defaults Do Not Come With It". `_dialectThemeDetected`, which imports the extender's own 5 `dialect-*` group fragments, never fires.

Use the `settings` block to switch off the stock theme chrome when a master page supplies a branded header and footer — otherwise both render, one above the other. Prefer this over hiding `#banner` / `#footer` with CSS: the setting is scoped to this layout set, whereas a `globalCSS` CET is injected across the instance and there is no site specific `body` class to scope such a rule to.

**When the master binds a `themeCSS` CET, these settings no longer apply.** The pages then take the master's own look and feel, so put the same switches in the master's `page-definition.json`, as `settings.themeSettings` beside `"themeName": "Classic"` (see "Binding Design to the Master via `settings`"). Verified on 2026.Q3.8: with a `themeCSS` CET bound to the master, `show-header` and `show-footer` set to `false` in this file, with or without `"themeName": "Classic"`, still rendered Classic's `#banner`, `#footer` and "Powered by" line; the same switches in the master's `settings` removed all three the next time the initializer fired. `themeName` and `themeSettings` were added to the master together, so which of the two is strictly required was not isolated.

> **A `themeCSS` CET is not applied through this file** — `metadata.json` has no key for a client extension. `themeName` selects the base **WAR theme** (Classic), nothing more. The binding the tree can express lives in the **master page's `page-definition.json`** `settings.themeCSSClientExtension` block (ERC `"LXC:" + <config-erc>`) — see "Binding Design to the Master via `settings`" under Master Pages above. The resolver at render time walks layout → master layout → layout set, so the master bind cascades to every page using it and **survives reprovision**.
>
> So leave `themeName` as `"Classic"` and let the style book (`defaultStyleBookEntry: true`) plus the `themeCSS` CET bound to the master drive appearance. Reach for the themeCSS CET for Clay level overrides that have no token — Classic exposes no `headings*` style book tokens, for instance.