---

paths:
  - "**/site-initializer/**"

---

# Site Initializer Format

> **Before authoring:** Load the skill for whatever you are about to author into this tree — `manage-objects`, `manage-pages`, `scaffold-fragment`, `theme-and-design`, or `manage-roles-permissions`. This card is the file format; the skills hold the failure modes.

Reference for the `manage-environments` and `scaffold-client-extension` skills when capturing or building a `siteInitializer` CET.

A site initializer is a client extension of type `siteInitializer`. When deployed and triggered, it creates a fully configured site from the directory tree below.

## Topic Cards

This card holds the directory tree, the token substitution and the client extension descriptor. Each part of the tree has its own card, which loads when you work on a file it covers:

| Files | Card |
| --- | --- |
| `layouts`, `layout-utility-page-entries`, and display page templates: `page.json`, `page-definition.json`, and how layouts are matched | `rules/site-initializer-pages.md` |
| `layout-page-templates/master-pages`, `layout-set`, and `style-books`: master pages, binding design through `settings`, and `metadata.json` | `rules/site-initializer-design.md` |
| `list-type-definitions`, the `object-*` directories, and `notification-templates`: objects, picklists, relationships, and entries | `rules/site-initializer-objects.md` |
| The JSON files at the root of the tree: `resource-permissions.json`, `roles.json`, `plo-entries.json`, `site-navigation-menus.json`, `user-accounts.json`, `accounts.json`, `commerce-channel.json`, and `site-settings.json` | `rules/site-initializer-root-files.md` |
| What another run of the initializer does to an existing site, and how to read its log | `rules/site-initializer-runs.md` |

The steps to apply a change, reprovision a site, and verify a run are in `skills/deploy-and-verify/SKILL.md` → "Site Initializer Changes".

## Directory Tree

```
client-extensions/<name>/
  client-extension.yaml
  site-initializer/
    account-group-assignments.json # {accountGroupExternalReferenceCode, accounts: [erc]}
    account-groups.json           # Account groups
    accounts.json                 # AccountEntry seed (ERC, type, customFields, postalAddresses, hierarchy)
    commerce-channel.json         # The site's Commerce channel (see `rules/site-initializer-root-files.md`: Channel's own fields only)
    documents/                    # Documents and media
      group/
        <folder-name>/
          <filename>
    fragments/                    # Page fragments
      company/                    # Collections at the company level (global), referenced by key ONLY, no siteKey
        <collection-key>/...      # Same nesting as group, below
      group/                      # Collections at the site level (referenced with key + siteKey)
        <collection-key>/
          collection.json         # {"name": ..., "description": ...}
          fragments/              # Required nesting level
            <fragment-name>/      # Dir name becomes the fragment "key"
              fragment.json
              index.html
              index.css
              index.js
              configuration.json  # Optional
    journal-articles/             # Web content (Journal) articles
      <article-name>.xml
      <article-name>.json
    layout-page-templates/        # Page templates and master pages
      display-page-templates/
        <template-name>/
          page-definition.json
          display-page-template.json  # NOT page-template.json, which is the descriptor of a page template (LayoutPageTemplateExportImportConstants, 2026.Q3.2); a DPT folder carrying the wrong name is silently skipped
                                      # {"contentType": {"className": "[$OBJECT_DEFINITION_CLASS_NAME:<Name>$]"}, "defaultTemplate": <bool>, "name": ...}: the token resolves for an object created live even in a tree with no object-definitions/ (2026.Q3.2); the DPT's friendly URL is its name lowercased and dashed
      master-pages/
        <master-name>/          # Dir name is cosmetic; the master "key" is derived from master-page.json "name" (see settings.masterPage.key)
          page-definition.json
          master-page.json       # {"name": ...} — NOT page-template.json
          thumbnail.png          # Optional
    layout-set/                   # Navigation and theme settings across the site
      public/
        metadata.json
    layout-utility-page-entries/  # 404, 500, Cookie Policy, Sign In... (verified on 2026.Q3.5)
      <name>/
        utility-page.json         # {"externalReferenceCode", "name", "type": "ErrorCode404" | "CookiePolicy" | ...}
        page-definition.json      # A css.css beside it becomes settings.css
      default-utility-page-entries.json  # Optional {"<type>": "<name>"}: which entry is the site's default
                                  # An entry whose ERC exists on the site (e.g. LFR-404-ERROR) is updated in place,
                                  # no duplicate. "defaultTemplate" in utility-page.json is NOT read: a new entry is
                                  # not created as the default unless default-utility-page-entries.json names it.
    layouts/                      # Site pages
      <NN-page-name>/             # NN prefix controls creation order
        page.json                 # Page metadata (type, name, friendlyURL)
        page-definition.json      # Content Page fragment composition
        <NN-child-page>/          # Nested child pages
          page.json
          page-definition.json
    list-type-definitions/        # Picklists; one raw ListTypeDefinition DTO per file
      <name>.json
      <name>.list-type-entries.json   # Optional; bare JSON array of entries
    notification-templates/       # Notification templates (+ optional *.object-actions.json)
    object-actions/               # Object actions
    object-definitions/           # One raw ObjectDefinition DTO per file
      <NN-name>.json
    object-entries/               # Seed object entry data
    object-fields/                # {"object-fields": [...], "objectDefinitionId"}; Aggregation fields go here (manage-objects)
    object-folders/               # Object folders
    object-relationships/         # One raw ObjectRelationship DTO per file
      <name>.json
    plo-entries.json              # Fragment i18n strings: [{key, value: "{\"en_US\": \"...\"}"}]
    resource-permissions.json     # Role grants on objects and other resources
    roles.json                    # Site roles — description/name_i18n MUST be objects keyed by locale
    site-configuration.json       # Settings for typeSite, manualMembership, and membershipRestriction
    site-navigation-menus.json    # Navigation menus (array of menus)
    site-settings.json            # OSGi configs scoped at the group level [{pid, properties}]
    style-books/                  # Style book entries
      <style-book-name>/          # Dir name IS the style book "key" (unlike master pages, whose key comes from "name")
        style-book.json
    taxonomy-vocabularies/        # Either company (across the portal, survives site deletion) or group
      <scope>/
        <vocab>.json              # The vocabulary: {"name": ...}
        <vocab>/                  # SAME NAMED folder holding its categories — a folder with no sibling <vocab>.json is skipped silently
          <category>.json         # {"name": ...}
    thumbnail.png                 # Site thumbnail (displayed in Site Admin)
    user-accounts.json            # Users (see `rules/site-initializer-root-files.md` — Inactive gotcha)
    workflow-definitions/         # Kaleo workflow definitions (XML/JSON) only; link them over REST (manage-object-logic → Approval Workflow)
```

> **`sxp-blueprints.json` silently does nothing on DXP bundles** — only an internal module that Liferay hosts reads it (confirmed independently on two 2026.Q2 instances). Seed Search Experiences blueprints over REST after provisioning instead, and remember the short code in the object's class name inside a blueprint's query is random per database — tokenize it (`[$OBJECT_DEFINITION_CLASS_NAME:<Name>$]` style) rather than hardcoding `#XXXX`.

## Token Substitution

Every file the initializer reads is passed through token replacement before it is parsed as JSON. Delimiters are `[$` and `$]`. This is how a file references an entity whose numeric ID cannot be known at authoring time.

A second form, `"[#KEY#]"`, replaces the token **together with its surrounding JSON quotes**, so the value lands as a raw number: `"classPK": "[#DOCUMENT_FILE_ENTRY_ID:/site-initializer/documents/group/<file>#]"` becomes `"classPK": 12345`. `SiteInitializerUtil.replace` handles `\"[#`…`#]\"` before `[$`…`$]` (from source). Use it wherever the DTO field is numeric.

Context tokens: `[$COMPANY_ID$]`, `[$GROUP_ID$]`, `[$GROUP_KEY$]`, `[$GROUP_FRIENDLY_URL$]`, `[$PORTAL_URL$]`.

Entity tokens are keyed by the entity's name or ERC, and are registered by the handler that creates the entity — so they generally resolve only for entities created by an **earlier** handler in the handler order (`rules/site-initializer-objects.md`). **Object definition tokens are the exception**: they are registered across the company for every published object, including ones created outside the tree — see "Object Definition Tokens Are the Exception" below before concluding a token will not resolve.

| Token | Resolves To |
| --- | --- |
| `[$OBJECT_DEFINITION_ID:<Name>$]` | Numeric object definition ID |
| `[$OBJECT_DEFINITION_CLASS_NAME:<Name>$]` | Fully qualified class name |
| `[$OBJECT_DEFINITION_PORTLET_ID:<Name>$]` | Portlet ID |
| `[$LIST_TYPE_DEFINITION_ID:<Name>$]` | Numeric picklist ID |
| `[$ROLE_ID:<Name>$]` | Numeric role ID |
| `[$LAYOUT_ID:<friendly-url>$]` | Numeric layout ID |
| `[$DDM_STRUCTURE_ID:<Name>$]`, `[$DDM_TEMPLATE_ID:<Name>$]` | Structure / template IDs |
| `[$TEMPLATE_ENTRY_ID:<Name>$]` | An information template's entry ID, registered by the `ddm-templates` directory for a `TemplateEntry` template (and for every existing one, by name). Map it as `ddmTemplate_[$TEMPLATE_ENTRY_ID:<Name>$]` to show the template's output, for example an object attachment's URL (`rules/page-types.md`). **Name each site's template uniquely in the company:** before the loop over files, `_addOrUpdateDDMTemplates` fills the token from every template in the company by name, and on a later run (template exists) it does not set it again, so a template with the same name on another site can win (2026.Q2.7 source). Created by a tree on 2026.Q2.7 too |
| `[$JOURNAL_ARTICLE_ID:<ERC>$]`, `[$BLOG_POSTING_ID:<ERC>$]` | Content IDs |
| `[$DOCUMENT_FILE_ENTRY_ID:<name>$]`, `[$DOCUMENT_URL:<name>$]` | Document ID / URL |
| `[$TAXONOMY_CATEGORY_ID:<resource-path>$]`, `[$TAXONOMY_VOCABULARY_ID:<Name>$]` | Taxonomy IDs. The category token is keyed by the category file's full path, e.g. `/site-initializer/taxonomy-vocabularies/company/<vocab>/<category>.json` (verified on 2026.Q3.2); an unresolved one stays literal with no error |
| `[$ASSET_LIST_ENTRY_ID:<Name>$]`, `[$SEGMENTS_ENTRY_ID:<Name>$]` | Collection / segment IDs. The segment tokens (`SEGMENTS_ENTRY_ID:`, `SEGMENTS_ENTRY_ERC:`, `SEGMENTS_ENTRY_SCOPE_ERC:`) are keyed by the entry's `segmentsEntryKey` in `segments-entries.json`, and resolve anywhere in a page definition, master or `fragmentConfig`, **including as a JSON key** (verified on 2026.Q3.5). Note that `addOrUpdateLayoutsContent` and `addLayoutPageTemplates` do not declare a dependency on `addOrUpdateSegmentsEntries`; it runs before them only because of the handler map's iteration order. A criteria segment's stored members (`segmentsentryrel`, read only into the user search index's `segmentsEntryIds`) are computed when the segment is added or updated, and by a job every `SegmentsConfiguration.segmentsPreviewCheckInterval` minutes (default 120). So users created after the run are missing there until the next fire or that job; create the users before the initializer that adds the segments, and the members are complete at once (verified on a fresh 2026.Q3.5 build). Experiences do not wait for it: on a fresh 2026.Q3.5 build holding only the admin's rows, a user in the Supervisor segment was served the Supervisor experience |
| `[$CLIENT_EXTENSION_ENTRY_ERC:<name>$]` | Client extension entry ERC |

The authoritative list is `stringUtilReplaceValues` in `BundleSiteInitializer`; the delimiters are in `SiteInitializerUtil.replace`.

### Object Definition Tokens Are the Exception — They See the Whole Company

The "registered by the handler that creates the entity" rule holds for most tokens, but **object definitions are exempt**, and assuming otherwise leads to needlessly abandoning the tree. `_addObjectDefinitions` runs a pass across the company *before* it reads a single file:

```java
getObjectDefinitions(companyId, true, WorkflowConstants.STATUS_APPROVED)
	-> _replaceObjectDefinitionValues(className, shortName, id, ...)
```

That registers `[$OBJECT_DEFINITION_ID:<Name>$]` and `[$OBJECT_DEFINITION_CLASS_NAME:<Name>$]` for **every published object definition in the company**, whoever created it, and only then registers them again for the ones it creates from the `object-definitions` directory.

So a tree may freely reference objects created live over `object-admin` — `resource-permissions.json`, the `object-actions` directory, `notification-templates/*.object-actions.json`, and the `object-relationships` directory all resolve against them. Two conditions:

- The object must be **published**. That pass filters on `STATUS_APPROVED`, so a draft definition registers no token.
- The token is keyed on the definition's **short name**, which equals `name` for a custom object.

**Do not generalize this to other entity types.** `[$LIST_TYPE_DEFINITION_ID:<Name>$]` is registered inside the per file loop in `_addOrUpdateListTypeDefinitions`, with no such pass, so it resolves only for picklists in this tree. When in doubt, find where the handler calls `stringUtilReplaceValues.put` — inside the loop means tree only, before the loop means across the company.

The practical upshot is that a **mixed layout is workable**: objects managed live over `object-admin`, their logic and permissions still authored in the tree and version controlled. Object definitions, fields, actions, notification templates, and entries are all scoped at the company level and survive site deletion, so they persist across the reprovisions that page and fragment work require. What is *not* reproducible is the objects themselves — a fresh bundle or a different environment starts without them, so say plainly which half of the data layer the tree actually rebuilds.

## `client-extension.yaml` for the Initializer

The tree the portal imports is always the project's **own** `site-initializer` directory; an `assemble` block cannot supply it, and several site projects share one tree only through a link. See `rules/client-extension-types.md` → "Where a `siteInitializer` Tree Comes From".

```yaml
<workspace-id>-site-init:
    name: <WorkspaceId> Site Initializer
    oAuthApplicationHeadlessServer: <workspace-id>-site-oauth
    siteExternalReferenceCode: <workspace-id>
    siteName: <WorkspaceId> Site
    type: siteInitializer

<workspace-id>-site-oauth:
    .serviceAddress: localhost:8080
    .serviceScheme: http
    name: <WorkspaceId> Site OAuth
    scopes:
        - Liferay.Headless.Site.everything
    type: oAuthApplicationHeadlessServer
```

## Triggering the Initializer

Deploy the CET. A `siteInitializer` CET that declares `siteExternalReferenceCode` creates or updates that site on deploy, and each deploy of a changed zip fires it again (`rules/site-initializer-runs.md`). A client extension initializer has no other trigger:

- **Not `POST /o/headless-admin-site/v1.0/sites` with `"templateType": "site-initializer"`.** That call looks `templateKey` up in `SiteInitializerRegistry`, which holds only bundles providing the `liferay.site.initializer` capability, keyed by bundle symbolic name. A CET bundle provides none: `SiteInitializerClientExtension` applies its zip itself through `putSiteSiteInitializer`. Every key answers `400` "No site initializer was found for site template key …" (verified on 2026.Q3.8 with the CET entry key, `LXC:` plus that key, the bundle symbolic name, and the project directory name).
- **Not Control Panel → Sites → Add.** Its list of initializers comes from the same registry (`SelectSiteInitializerDisplayContext`, from source).

## References

- Sample site initializer: [liferay-sample-site-initializer](https://github.com/liferay/liferay-portal/tree/master/workspaces/liferay-sample-workspace/client-extensions/liferay-sample-site-initializer)
- Production site initializer: [site-initializer-cms](https://github.com/liferay/liferay-portal/tree/master/modules/apps/site-initializer/site-initializer-cms)
- CET type details: `rules/client-extension-types.md`
- OAuth scopes: `rules/oauth-scopes.md`