---

paths:
  - "**/site-initializer/layout-page-templates/display-page-templates/**"
  - "**/site-initializer/layout-utility-page-entries/**"
  - "**/site-initializer/layouts/**"

---

# Site Initializer Pages

Part of `rules/site-initializer-format.md`, which holds the directory tree, the token substitution and the client extension descriptor.

## How Layouts Are Matched and Ordered

`_addOrUpdateLayout` keys layouts by **friendly URL only** (`fetchLayoutByFriendlyURL`: group + private + URL) — not by name or type. Verified in 2026.Q2 source; two consequences:

- **Type mismatch = hard delete.** If a layout exists at that friendly URL with a *different* `type` than the initializer declares, the importer calls `deleteLayout(existing)` then `addLayout` fresh — destroying the old page's portlets and preferences, and repeating that on every redeploy. Same URL + same type is a benign update in place. So a Content page at `/search` in the tree would DELETE an OOTB Widget `/search` page; it happened on 2026.Q3.5, where the LDM seed's Guest site holds a hidden Widget `/search` and a Content `/search` from a tree replaced it on its first import. Never let an authored layout collide by URL with a page of a different type you want to keep.
- **Ordering has two mechanisms.** New pages are appended by `addLayout` (priority = max+1) in sorted directory order, so on a fresh site the bare `NN-` prefix alone sets order. A `page.json` `"priority"` key fires `updatePriority`, which sorts them again and **renumbers ALL siblings sequentially from 0** — a value outside the range is normalized to the last slot, not ignored. Rule of thumb: directory numbering orders only pages the initializer *creates*; to reorder **a page that already exists** (e.g. an OOTB one) you must set an explicit `priority` — the update path skips priority when the key is absent.

## `page.json` Format

```json
{
	"friendlyURL": "/home",
	"hidden": false,
	"name": "Home",
	"name_i18n": {
		"en_US": "Home"
	},
	"permissions": [
		{
			"actionIds": [
				"VIEW"
			],
			"roleName": "Guest",
			"scope": 4
		}
	],
	"private": false,
	"system": false,
	"type": "Content"
}
```

`type` passes straight through (lowercased, `widget`→`portlet`) to `LayoutLocalService.addLayout`, so any `LayoutConstants.TYPE_*` string works — not just the common four. Verified values: `"Content"`, `"Portlet"`/`"Widget"`, `"URL"`, `"Embedded"`, `"link_to_layout"`, and **`"node"` = a Page Set** — a container parent that cannot be browsed (redirects to its first child) that needs **only `page.json`, no `page-definition.json`** (`_addOrUpdateLayoutContent` returns early for every type except Content). `"hidden": true` hides a page from navigation. A `content` child page still needs a minimal `page-definition.json` with `settings.masterPage.key` to pick up the master.

Two `page.json` facts that are easy to get wrong:

- **Every layout is granted Guest VIEW automatically** (`setAddGuestPermissions(true)` at addLayout), and the `permissions` array only **sets** the roles you list — omitting Guest does NOT remove that grant. To make a page visible only to members, list Guest with an **empty `actionIds`** array (an empty set deletes the resource permission row); this runs after addLayout each time, so it is idempotent on redeploy:

  ```json
  "permissions": [
  	{"actionIds": ["VIEW"], "roleName": "Site Member", "scope": 4},
  	{"actionIds": [], "roleName": "Guest", "scope": 4}
  ]
  ```

  Access at the page level belongs here, not in fragment FreeMarker role checks — a fragment has no ACL and gating it couples visibility to one placement. Liferay automatically hides nav links to pages the user cannot view.
- **`friendlyURL` has reserved tokens that abort the entire run** (`LayoutFriendlyURLException` KEYWORD_CONFLICT): any single segment equal to a **locale code** (all ~67 available locales — `/cs` is Czech, also `/de /fr /es /it /ja /pt` and the `en-us` forms), a `layout.friendly.url.keywords` reserved word (`api`, `c`, `combo`, `group`, `image`, `language`, `o`, `osgi`, `page`, `rest`, `web`, `webdav`, `widget`, …), or a portlet friendly URL mapper name (`search`, `blogs`, `asset_publisher`, …). Pages with a single letter, such as `/a` and `/b`, fail the same way (`LayoutImpl.validateFriendlyURLKeyword`, verified 2026.Q3.2). Prefer descriptive slugs with multiple words (`/customer-service`, never `/cs`), especially when preserving legacy slugs in a migration. **An object definition's `friendlyURLSeparator` is reserved the same way**, including a CMS structure's: with a structure whose separator is `news`, a page at `/news` aborted the whole run (`LayoutFriendlyURLException`, no detail in the log), and after the separator became `article`, creating `/article` answered `500`. Choose separators that no page will use (verified on 2026.Q2.7). A portlet mapper name does not always block a page: `/calendar` (the Calendar portlet's `friendly-url-mapping`) was accepted on 2026.Q2.7, and so was a Content page at `/search`, on the Guest site and on a regular site.

## `page-definition.json` Format

Mirrors the `pageDefinition` field of the Headless Admin Site page API. Minimum shape for an empty content page:

```json
{
	"pageElement": {
		"pageElements": [
		],
		"type": "Root"
	},
	"version": "1.0"
}
```

Add fragment elements under `pageElements` to compose the layout. Each fragment element references its fragment by `key` (the fragment's directory name under `fragments/group/<collection-key>/fragments`) and `siteKey` (the `[$GROUP_KEY$]` token, which resolves to the current site):

```json
{
	"definition": {
		"fragment": {
			"key": "<fragment-name>",
			"siteKey": "[$GROUP_KEY$]"
		}
	},
	"type": "Fragment"
}
```

Built in fragments instead use a combined `key` with no `siteKey` (e.g. `"key": "BASIC_COMPONENT-paragraph"`). The importer reads `key`/`siteKey` only — a fragment element written with `collectionExternalReferenceCode`/`fragmentEntryKey` is silently dropped and the page renders blank.

**Fragments at the company level (`fragments/company/...`): reference them by `key` alone, or with `"siteKey": "[$COMPANY_ID$]"`.** The importer looks `siteKey` up as a group key. The company (Global) group's key is the company ID, so `[$COMPANY_ID$]` resolves to it; a bare `key` with no `siteKey` falls back to Global (`FragmentLayoutStructureItemImporter._getFragmentEntry`, `useGlobalAsFallback`). Any other `siteKey` that names no group — typically **another instance's company ID**, which is what a page definition exported from an older demo carries — skips the fragment silently: no log line, and the page imports with that element missing (verified on 2026.Q3.5: a page whose company fragments kept the old company ID imported with 0 `fragmententrylink` rows). Two more behaviors of company fragments worth knowing: they **survive site deletion** (they are scoped at the company level), and an edit deployed through a delete+redeploy reprovision can land as a **Draft** in the fragment library (needing a UI publish) — whereas a plain redeploy with no site delete upserts straight to the live version.

More import traps, verified on 2026.Q2.7 unless a later release is named:

- **`pageElements` must be a FLAT array of PageElement objects.** A nested array (an array of arrays, e.g. a generator emitting `[[card, card], [card, card]]` instead of two `Section` objects each holding cards) throws Jackson `MismatchedInputException: Cannot deserialize ... PageElement from Array value` in `LayoutsImporterImpl._importPageElement` — and **silently leaves the page blank** (layout row created, zero `fragmententrylink` rows). Diagnose an empty page by counting `fragmententrylink where classpk = <plid>`; if 0, grep the log for `MismatchedInputException`.
- **Multicolumn layout is `Section → Row → Column → (inner Section) → Fragment`** — `Column.size` values sum to 12. `ColumnDefinition` is NOT a valid type and aborts the entire site init; the full valid enum is in `rules/page-types.md`.
- **`settings.css` is imported, but a page that has a master never renders its own.** The importer stores it in `layout.css`, and the page's `<style>` comes from `Layout.getCssText()` (2026.Q3.5): a layout that inherits look and feel gets the **layout set's** CSS; otherwise, if it has a master, it gets **the master's** `getCssText()`; only a layout with no master uses its own. So the CSS that reaches every page is the **master's** `settings.css`, and only when the master does not inherit look and feel, which means its `settings.themeName` must name a **deployed** theme. An unresolved `themeName` (for example `"Dialect"` on a bundle without it) sets `themeId` null, the master inherits, and the layout set's (usually empty) CSS is emitted instead, with no error. Verified on 2026.Q3.5: with the master's `themeName` `"Dialect"` no page emitted the master's CSS; with `"Classic"` every page using the master did, including pages with no `settings.css` of their own. A page's own `settings.css` stays in `layout.css` unrendered. For CSS that belongs to one page only, use a `globalCSS` CX or a fragment's CSS.
- **A `colorPalette` value in `fragmentConfig` must be an object, `{"cssClass": "success"}`, never a bare string.** The importer wraps a string as `{"color": "success"}` (`FragmentLayoutStructureItemImporter._toFreeMarkerFragmentEntryProcessorJSONObject`) and keeps a map as given. A fragment that reads `configuration.<field>.cssClass` then fails FreeMarker at import, which rolls back the **entire** site. `headless-delivery`'s page definition GET returns these values flattened to a string, so a page definition exported over REST hits this (verified on 2026.Q3.5).
- **A custom `FragmentRenderer` placed by an import gets a link with an EMPTY `html`.** The importer creates links through `FragmentEntryLinkLocalService`; a renderer whose markup is set by a `FragmentEntryLinkService` wrapper (the page editor's path) never gets it, so a renderer that delegates to the fragment entry renderer renders nothing, and its drop zone's children never show, while the link rows and counts look right (verified on 2026.Q3.5 with a personalized drop zone). Set the markup in a `ModelListener<FragmentEntryLink>` (`onBeforeCreate`/`onBeforeUpdate`, when `rendererKey` is yours and `html` is blank), which covers every path. Check `length(html)` of the links, not only their count.
- **A fragment element whose `key` matches neither a fragment nor a registered renderer is dropped together with every element nested in it**, with no log line (the importer collects a warning message that nothing prints). A missing custom `FragmentRenderer` that wraps a drop zone therefore takes its whole subtree with it. Count `fragmententrylink` rows per plid against the source.
- **A `Collection` element needs its full display config at the `definition` level, or the import NPEs and silently rolls back.** `collectionConfig` holds ONLY `collectionReference` + `collectionType`; `numberOfItems`, `numberOfItemsPerPage`, `numberOfPages`, `numberOfColumns`, `displayAllItems`, `displayAllPages`, `showAllItems`, `paginationType`, `listStyle`, `listItemStyle`, `templateKey`, `collectionViewports` are all **siblings of `collectionConfig`** — the importer reads them straight off `definition`. Only `numberOfColumns` and `numberOfItems` are unboxed without a null check (`layout-impl` `CollectionLayoutStructureItemImporter`, from source), so those two are the hard requirement; a missing one throws an NPE that rolls back the **entire** template/page import, logged only as a bare WARN. `collectionViewports[].id` is lowerCamel (`landscapeMobile`). When a composition change "will not take" despite a correct artifact, enable DEBUG on `com.liferay.layout.internal.importer` to surface the swallowed stack.
- **A property the `page-definition.json` schema does not allow crashes the import with a bare `StackOverflowError`** (the everit validator loops through the schema's references to itself instead of reporting "additionalProperties"). Every definition in `page_definition_json_schema.json` is `additionalProperties: false`, and properties differ by type — e.g. `gutters` is valid on a `Row` but NOT on a `Collection`. Validate each element's `definition` against the schema def for its type before shipping.
- **`fragmentStyle.backgroundImage` (and `backgroundFragmentImage`) as a string aborts the whole init** with `ClassCastException: String cannot be cast to Map` — they are the only style keys cast without a type check (2026.Q3.2). **The Map shape renders on 2026.Q3.5:** a Section's `"fragmentStyle": {"backgroundFragmentImage": {"title": {"value": "<title>"}, "url": {"value": "/documents/d/<library>/<slug>"}}}`, the shape a `headless-delivery` page definition GET exports, is stored as the container's `styles.backgroundImage {title, url}`, emitted as `--lfr-background-image-<itemId>: url(…)`, and paints (`background-size: cover`; verified in a browser on a fresh import). On 2026.Q3.2 the same Map shape imported but did not render; there, for a background on each instance, declare an editable `<img data-lfr-editable-type="image">` in the fragment, place it behind the content with CSS, and set it through `fragmentFields` like any image.
- **A Section's padding goes in `fragmentStyle`**, as strings of the spacing scale: `"fragmentStyle": {"paddingLeft": "3", …}`. The same keys under `layout` (`"layout": {"paddingLeft": 3}`) import without an error and render no padding; `layout` holds `widthType` and the margins the exports carry (verified on 2026.Q3.5 by render).
- **A `Widget` element embeds a classic portlet:** `{"definition": {"widgetInstance": {"widgetConfig": {}, "widgetName": "com_liferay_login_web_portlet_LoginPortlet"}}, "type": "Widget"}`. `widgetConfig` holds flat portlet preferences. Verified on 2026.Q3.2 with the Login portlet. **The User Personal Bar works the same way in a master** (`com_liferay_product_navigation_user_personal_bar_web_portlet_ProductNavigationUserPersonalBarPortlet`, `portletSetupPortletDecoratorId: barebone`; verified on 2026.Q2.7): it renders per request, the avatar and personal menu for a signed in user and a "Sign In" button for Guest, and a Guest render after a signed in one got the button, not the avatar. Its wrapper is `lfr-layout-structure-item-<widget name lowercased, _ as ->`, so a theme can hide it with `.signed-out .lfr-layout-structure-item-com-liferay-product-navigation-user-personal-bar-web-portlet-productnavigationuserpersonalbarportlet` (Classic puts `signed-in`/`signed-out` on `<body>`).
- **Search widgets take their settings in `widgetConfig` too** (verified on 2026.Q3.5): the Blueprint Options widget's `sxpBlueprintExternalReferenceCode`, the Search Bar's `includeAttachments`, and a widget template as `"displayStyle": "ddmTemplate_<KEY>"` with `"displayStyleGroupExternalReferenceCode": "<site ERC>"` (an exported numeric `displayStyleGroupId` names another database's group). `ddm-templates/<dir>/ddm-template.json` creates such a widget template in the site: `className` the widget's template handler (`com.liferay.portal.search.web.internal.custom.facet.portlet.CustomFacetPortlet`, `com.liferay.portal.search.web.internal.result.display.context.SearchResultSummaryDisplayContext`), `resourceClassName` `com.liferay.portlet.display.template.PortletDisplayTemplate`, and a `ddmTemplateKey` of your choosing. Every later run updates it, adding a `ddmtemplateversion`.
- **`widgetConfig` is written to the layout's own preference row, and a portlet that reads a row at the site level still gets it** (2026.Q3.5, a Breadcrumb on a master). The importer stores it with owner 0 and the layout's `plid` (`PortletPreferencesPortletConfigurationImporterImpl`). The Breadcrumb and the navigation menu read their settings from a row **at the site level** instead (owner the group, `plid` 0), which `RuntimeTag` creates on the widget's first render, from the layout's values, when none exists. Each import draws the widget a new instance ID and deletes the old instance's rows, the row at the site level included, so every import's first render creates the row at the site level afresh from `widgetConfig`. So a widget's settings in `widgetConfig` reach every page (verified: 8480's 7 breadcrumb preferences in a master's `widgetConfig` rendered "Company › Site › Page" on a fresh site, and again after another run). The links themselves do not change: a link comparison cannot see a `widgetConfig` change; a render can.
- **A fragment's `[@liferay.navigation_menu /]` cannot be configured from a tree** (2026.Q3.5). The macro renders `SiteNavigationMenuPortlet` **without an instance ID**, so it uses one row at the site level, which Classic's own header (`navigation.ftl`) also renders and creates first, with only `{"portletSetupPortletDecoratorId": "barebone", "destination": "/search"}`. With no menu selected it lists the site's pages. `default_preferences` on the macro apply only when that row is created (`RuntimeTag:300–310`), so they lose to Classic's on any site whose pages rendered before; the row is tied to no page, so no import writes or deletes it; no handler writes portlet preferences, and no headless API that does was found. A site that chose a menu for it (an old demo, through the UI) kept that choice in this row, outside every export. Write the row after the import with a small OSGi endpoint (`PortletPreferencesLocalService.getPreferences(companyId, groupId, PREFS_OWNER_TYPE_LAYOUT, PREFS_PLID_SHARED, portletId)`, `setValues`, `updatePreferences`), naming the menu by `siteNavigationMenuExternalReferenceCode` and the template by `displayStyle` plus `displayStyleGroupExternalReferenceCode`; the old numeric IDs are not needed. Verified: the header then listed the Header Menu with its dropdown, and the row survived later runs. Or replace the macro with the Menu Display renderer, which takes its menu from `fragmentConfig` (`skills/manage-pages/SKILL.md`), at the cost of its own markup.
- **A fragment's `<lfr-drop-zone>` does not render from an initializer import by itself** — the importer builds the layout structure from the `page-definition.json` tree, not the fragment HTML. Declare an explicit `{"definition": {}, "pageElements": [...], "type": "FragmentDropZone"}` child on the Fragment element, and nest the dropped fragments inside it. (Adding the fragment again manually in the editor works — the editor parses the HTML — which makes this easy to misdiagnose.) **List the `FragmentDropZone` children in the order the zones appear in the fragment's HTML.** On the published page, `DropZoneDocumentFragmentEntryProcessor` fills the ith `<lfr-drop-zone>` with the ith child, and a child's `definition.fragmentDropZoneId` is matched only in edit mode (verified on 2026.Q3.8: a child naming `right`, listed first, rendered in the left zone).