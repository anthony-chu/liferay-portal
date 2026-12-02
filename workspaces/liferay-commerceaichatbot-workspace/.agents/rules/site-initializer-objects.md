---

paths:
  - "**/site-initializer/list-type-definitions/**"
  - "**/site-initializer/notification-templates/**"
  - "**/site-initializer/object-actions/**"
  - "**/site-initializer/object-definitions/**"
  - "**/site-initializer/object-entries/**"
  - "**/site-initializer/object-fields/**"
  - "**/site-initializer/object-folders/**"
  - "**/site-initializer/object-relationships/**"

---

# Objects and Picklists

Part of `rules/site-initializer-format.md`, which holds the directory tree, the token substitution and the client extension descriptor.

> **There is no `batch` directory in a site initializer.** `BundleSiteInitializer` reads a fixed set of directories, and `batch` is not one of them. Files placed in `site-initializer/batch/*.batch-engine-data.json` are packaged into the deployed zip and then silently ignored: the build succeeds, the site provisions, and no objects appear. The only signal is `Invoking addOrUpdateListTypeDefinitions took 0 ms` in the log. The `*.batch-engine-data.json` envelope with a `configuration.className` block belongs to the separate **`batch` CET type**, not here.

Each file holds a single **raw DTO** — no `configuration` wrapper and no `items` array. Handlers run in a fixed order, so a file may reference anything produced by an earlier handler:

`list-type-definitions` → `object-folders` → `object-definitions` → `object-relationships` → `object-fields` → `publishObjectDefinitions` → account restrictions → `object-actions` → `object-entries`

Because `publishObjectDefinitions` runs after the definitions are created, **omit `status` from an object definition file** — the initializer publishes it. Account restriction is applied automatically after publishing, from the definition's own `accountEntryRestricted` + `accountEntryRestrictedObjectFieldName` — no manual PUT needed. On an **existing** definition, the PATCH from a later run applies it too, but only to a field that already exists: a relationship added by the same run is created after the definition update, so restricting on it rolls the whole run back (`ObjectDefinitionAccountEntryRestrictedObjectFieldIdException`; verified on 2026.Q3.5). Add the relationship in one fire and the restriction in the next. Details and the open case of an entry with no account: `skills/manage-objects/SKILL.md` → "Account Restriction".

Additional pipeline facts (verified 2026.Q2.7):

- **Reserved system fields in a definition file must carry `"system": true`.** A reserved name (`externalReferenceCode`, `status`, `createDate`, …) at `system: false` routes through `addCustomObjectField` → `MustNotBeReserved` → the atomic rollback. This **only surfaces on a fresh DB**: on a populated instance the object already exists, so the upsert skips creation, and the bad field is never hit — the bug hides until the next clean rebuild. Diagnose via `MustNotBeReserved` in the log, not the misleading symptoms in the entry counts downstream.
- **`friendlyURLSeparator` collisions abort publish.** `ObjectDefinitionFriendlyURLSeparatorException: Other asset types may use this prefix` means the separator derived from the name collides with another asset's resolver. Set `"friendlyURLSeparator": "l"` on the definition, which skips that validation. It is not the default: the default is `c_<lowercased name>`, and with `l` entries get no `friendlyUrlPath`, so their display URL becomes `/web/<site>/l/<entryId>` (verified 2026.Q3.2).
- **On 2026.Q2.7 the `object-fields` directory is how a live object grows.** There `patchObjectDefinition` does NOT add new fields to an object that is already published, so field additions go in `object-fields/<name>.json`: `{"object-fields": [...], "objectDefinitionId": "[$OBJECT_DEFINITION_ID:<Name>$]"}`. Idempotent; fresh builds create the fields from the definition, existing instances get them from this file. **From 2026.Q3.5 the definition file is enough:** a field added to it was created on the next run on 2026.Q3.5 (next item) and on 2026.Q3.8 (verified). The `object-fields` file is still the way to add fields to a system object.
- **On 2026.Q3.5 another run makes a published object match its definition file, deleting fields too.** An existing definition is updated with `patchObjectDefinition` (`putObjectDefinition` when the file says `"updateStrategy": "UPDATE"`, `BundleSiteInitializer:1300–1376`). The PATCH sends the file's `objectFields` to `putObjectDefinition` (`ObjectDefinitionResourceImpl.preparePatch`), which deletes every custom field the body leaves out, except relationship fields (`:790–866`). Verified:
	- a later run **added** two Attachment fields listed in the file to a published object;
	- after one of them was **removed from the file**, the next run **deleted** it, although it held data: its column, its `DOWNLOAD_<FIELD>` resource action, that action's bit in every grant, and its labels. A further run did not bring it back.

  So removing a field from a definition file is a delete on every instance at the next run, rather than doing nothing, and its data goes with it. Drop its actions from `resource-permissions.json` in the same change: the handler skips a whole grant whose `actionIds` name an action that does not exist, logging only `No resource action found with name …` (`_addOrUpdateResourcePermissions`, the `containsAll` check, `BundleSiteInitializer:3800`). So a stale action costs the role all its other actions in that grant on a fresh build. The `object-fields` file above is still the way to add fields to a system object.
- **On 2026.Q2.7 the same run keeps fields its file leaves out.** q2.7's `BundleSiteInitializer` calls `patchObjectDefinition(id, <file body>)`, and a field another tree added (through its own `object-fields` file) survived another run of the definition's tree with its data (verified live, 10 such fields on an object scoped at the site level). So one tree may own a shared object's definition and another tree add host fields to it on q2.7; an upgrade to a release that deletes them must move those fields into the definition's own file or a later step.
- **A later run never changes an existing display page template's content type.** The importer finds a DPT by name, and with the initializer's `OVERWRITE` strategy updates its **name only** (`LayoutsImporterImpl._processLayoutPageTemplateEntry`; the class is set only on create, 2026.Q2.7 source). So when the object a DPT renders is replaced by another of the same name (`[$OBJECT_DEFINITION_CLASS_NAME:<Name>$]` then resolves to the new class), the existing DPT keeps the old class, the new entries have no default display page, and the entry URLs answer `404`. Delete the DPT before the next run; that run recreates it on the new class.
- **Objects scoped at the depot level reject entry writes unless they accept the depot.** A scoped POST/PUT to `/o/c/<plural>/scopes/{assetLibraryKey}` returns a bare, unlogged 404 (`_validateGroupId` throws) while scoped GET works — a misleading asymmetry. Add `"objectDefinitionSettings": [{"name": "acceptAllGroups", "value": "true"}]` to the definition (PATCHes live on a published definition, immediate, no republish). Or list the depot by ERC in `acceptedGroupExternalReferenceCodes`; whether that list survives the depot being recreated on a rebuild was not tested. Prefer the list where it holds: `acceptAllGroups` opens the object to **every** depot. It holds about ten depots: it is stored as numeric group IDs in a `VARCHAR(75)`, and a longer list fails the definition write (verified 2026.Q2.7). Deleting the last listed depot silently rewrites the setting to `acceptAllGroups: true` (verified 2026.Q3.2).
- **The `object-entries` directory upserts by ERC and never deletes.** Rows absent from the file are left in place, so use stable ERCs that overlap rows that already exist to update in place instead of orphaning.
- **The `object-entries` directory cannot write CMS entries (scoped at the depot level).** `_addOrUpdateObjectEntries` writes with the initializer's site as scope, which a definition scoped at the depot level refuses (`ObjectEntryGroupIdException.InvalidGroupIdForScope`), rolling the run back. Write Space entries over REST instead (from source).
- **A template element the importer cannot read stops that template's import partway, silently.** On a later run, a display page template holding a `BASIC_COMPONENT-button` with a literal `fragmentLink.value_i18n` href had its **draft's** links replaced and stopped there: no structure written, nothing published, the live template unchanged, no log line (2026.Q3.5). Compare the live and draft link counts of a changed template after a run.

## `list-type-definitions/<name>.json`

A raw `ListTypeDefinition`. `listTypeEntries` may be inline (as below), or in a sibling `<name>.list-type-entries.json` holding a bare JSON array — the definition loop skips files ending in `.list-type-entries.json`.

**A later run does not change the entries of a picklist that already exists** (measured on 2026.Q2.7): an entry the file adds is not created, and an entry whose `name` changed keeps its old name. The picklist is right on a fresh build and wrong after every later run, silently. Write entry changes to the live picklist over `headless-admin-list-type` after the run: `POST /list-type-definitions/{id}/list-type-entries` for a missing key, `PUT /list-type-entries/{id}` (keeping its `key` and ERC) for a new name. Compare first, and never delete an entry a stored entry may still hold. **Give every entry an ERC unique within its picklist.** Entries upsert by ERC, so two entries whose ERCs collide (for example two long keys cut to the same 75 character prefix) become one entry, carrying the second's name under the first's key: the other option is gone, and a form submission that picks it fails with only a generic error.

```json
{
	"externalReferenceCode": "REGISTRATION_STATUS",
	"listTypeEntries": [
		{
			"externalReferenceCode": "REGISTRATION_STATUS_PENDING",
			"key": "pending",
			"name": "Pending"
		}
	],
	"name": "Registration Status"
}
```

## `object-definitions/<NN-name>.json`

A raw `ObjectDefinition`. Reference a picklist by **ERC**, via `listTypeDefinitionExternalReferenceCode` on the field:

```json
{
	"externalReferenceCode": "REGISTRATION",
	"label": {
		"en_US": "Registration"
	},
	"name": "Registration",
	"objectFields": [
		{
			"businessType": "Picklist",
			"label": {
				"en_US": "Status"
			},
			"listTypeDefinitionExternalReferenceCode": "REGISTRATION_STATUS",
			"name": "registrationStatus",
			"required": true
		}
	],
	"panelCategoryKey": "control_panel.object",
	"pluralLabel": {
		"en_US": "Registrations"
	},
	"scope": "company",
	"titleObjectFieldName": "attendeeName"
}
```

Keep `panelCategoryKey` because the object has no admin menu entry without it. See `skills/manage-objects/SKILL.md`.

Custom field names are validated against a reserved list. `name`, `email`, `location`, and `company` are fine; `status`, `id`, `creator`, `keywords`, and `userId` are rejected. A collision throws `ObjectFieldNameException$MustNotBeReserved`, which **aborts initialization and rolls back the entire site creation transaction**, leaving no site, no objects, and no picklists. See `skills/manage-objects/SKILL.md` for the full list.

A status field is the usual reason to reach for `"state": true`, and that flag makes `defaultValue` and `defaultValueType` **mandatory** on the same field. Omitting them throws `ObjectFieldSettingValueException.MissingRequiredValues` — which rolls the site back exactly like a reserved name does, and reads as "the CET never deployed":

```json
{
	"businessType": "Picklist",
	"label": {
		"en_US": "Status"
	},
	"listTypeDefinitionExternalReferenceCode": "REGISTRATION_STATUS",
	"name": "registrationStatus",
	"objectFieldSettings": [
		{
			"name": "defaultValue",
			"value": "pending"
		},
		{
			"name": "defaultValueType",
			"value": "inputAsValue"
		}
	],
	"required": true,
	"state": true
}
```

`defaultValue` is the picklist **entry key**, and it must match an entry the `list-type-definitions` handler created earlier — a typo here is a rollback, not a warning. Liferay then generates a fully connected `stateFlow` allowing every transition; constrain it explicitly if a state should be terminal. See `skills/manage-objects/SKILL.md` for the live API equivalent.

## `object-relationships/<name>.json`

A raw `ObjectRelationship`. This handler resolves the parent by **numeric ID** (`getObjectDefinitionId1()`), so ERC fields alone do not work here — use `[$OBJECT_DEFINITION_ID:<Name>$]` tokens, keyed on the object definition `name`:

```json
{
	"deletionType": "cascade",
	"externalReferenceCode": "EVENT_REGISTRATIONS",
	"label": {
		"en_US": "Registrations"
	},
	"name": "eventRegistrations",
	"objectDefinitionId1": "[$OBJECT_DEFINITION_ID:Event$]",
	"objectDefinitionId2": "[$OBJECT_DEFINITION_ID:Registration$]",
	"objectDefinitionName2": "Registration",
	"type": "oneToMany"
}
```

`deletionType` is `cascade`, `disassociate`, or `prevent`. Creating the relationship adds an `r_<relationshipName>_c_<parent>Id` field to the child object; set that field when creating a child entry over REST.

The field sits on the child but is named for the **parent**, first letter lowercased — the relationship above puts `r_eventRegistrations_c_eventId` on `Registration`, not `..._c_registrationId`. Getting it wrong is silent: the unknown key is ignored, the child is created with the FK left at `0`, and the POST still returns `200`. There is an ERC twin, `r_eventRegistrations_c_eventERC`, which is what OData relationship filters require (see `skills/manage-objects/SKILL.md`).

Do **not** copy `"system": true` from portal internal initializers (seo-studio, ai-hub) — it makes the object or picklist nonmodifiable.

## `object-entries/<name>.json`

Write one file per object. `objectDefinitionName` names the object, with or without the `C_` prefix, and `object-entries` (hyphenated) holds raw `ObjectEntry` DTOs:

```json
{
	"object-entries": [
		{
			"externalReferenceCode": "EVENT_LAUNCH",
			"title": "Launch"
		}
	],
	"objectDefinitionName": "Event"
}
```

A bare JSON array fails with `A JSONObject text must begin with '{'` and rolls back the site. A misspelled key, such as `objectEntries`, is skipped silently and logs `Invoking addOrUpdateObjectEntries took 0 ms`. Entries are written inside the portal, so the initializer's OAuth scopes do not apply to them. Verified on 2026.Q1.