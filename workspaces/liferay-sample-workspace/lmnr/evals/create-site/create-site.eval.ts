/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

import {existsSync} from 'node:fs';
import {type Page, chromium} from 'playwright';

import {type AgentOutput, createAgentTask} from '../lib/agentTask';
import {config} from '../lib/config';
import {skillsInvokedEvaluator} from '../lib/evaluators';
import {
	LIFERAY_AUTH,
	type LiferayPage,
	type ObjectDefinition,
	type ObjectEntry,
	type ObjectField,
	fetchLiferay,
	fetchObjectDefinition,
	fetchObjectEntries,
} from '../lib/liferay';
import {runEvaluation} from '../lib/runEvaluation';
import {words} from '../lib/words';

const data = [
	{
		data: 'Please create a site for me for an upcoming DEVCON event. Please create three pages in this site. The first page should have a prominent section highlighting the event. The page should also display other upcoming events. The second page should display upcoming events along with their dates, locations, and spots remaining. The third page should present a registration form, where users can register for an event for their choice. We already have the event and registration objects defined. There should be a menu across the top linking the three pages. Please build the pages so that they can be rearranged or reused. You do not need to confirm scope with me. You may not consult any `liferay-portal` repository files (remotely or locally). You should not have to restart the portal instance for any reason.',
		target: {
			skillsInvoked: ['build-site'],
		},
	},
];

interface SiteResult {
	fragments: string[];
	pages: string[];
	site: string;
	siteInitializer: string;
}

interface Control {
	options: string[];
	values: string[];
}

interface EventEntry extends ObjectEntry {
	capacity?: number;
	dateRangeLabel?: string;
	endDate?: string;
	location?: string;
	name: string;
	spotsRemaining?: number;
	startDate?: string;
}

interface Fragment {
	key: string;
	name: string;
}

interface FragmentSet {
	externalReferenceCode: string;
}

interface RenderedPage {
	controls: Control[];
	labels: string[];
	links: Set<string>;
	text: string;
}

interface Site {
	externalReferenceCode: string;
	friendlyUrlPath: string;
	id: number;
	name: string;
}

interface SiteInspection {
	eventDefinition?: ObjectDefinition;
	eventEntries: EventEntry[];
	fragments: Fragment[];
	pages: SitePage[];
	registrationDefinition?: ObjectDefinition;
	registrationEntries: ObjectEntry[];
	siteFound: boolean;
}

interface SitePage extends RenderedPage {
	fragmentKeys: string[];
	title: string;
	url: string;
}

interface SitePageResponse {
	friendlyUrlPath: string;
	pageDefinition?: unknown;
	title: string;
}

const STRUCTURED_OUTPUT_SCHEMA = {
	additionalProperties: false,
	properties: {
		fragments: {
			description:
				"Names of the fragments created for the site, copied verbatim from the `name` field of each fragment's `fragment.json`, e.g. ['Hero Banner', 'Event Card', 'Registration Form'].",
			items: {type: 'string'},
			type: 'array',
		},
		pages: {
			description:
				"Names of the pages created in the site, e.g. ['Home', 'Events', 'Register'].",
			items: {type: 'string'},
			type: 'array',
		},
		site: {
			description:
				"Exact display name of the site created, copied verbatim from the `siteName` field of the site initializer's client-extension.yaml. Not the external reference code (`siteExternalReferenceCode`) and not the initializer's own `name` — e.g. for an initializer named 'DEVCON Site Initializer' with siteExternalReferenceCode 'DEVCON_SITE' and siteName 'DEVCON', the correct value is 'DEVCON'.",
			type: 'string',
		},
		siteInitializer: {
			description:
				"Workspace relative path of the site initializer client extension created, e.g. 'lmnr/client-extensions/01-devcon-site-initializer'.",
			type: 'string',
		},
	},
	required: ['siteInitializer', 'site', 'pages', 'fragments'],
	type: 'object',
};

/** Objects the `event-registration-batch` client extension deploys as a precondition. */
const EVENT_OBJECT_NAME = 'Event';

const REGISTRATION_OBJECT_NAME = 'Registration';

/** Compared shape-insensitively: agents pick their own casing and word separators. */
function normalize(value: string) {
	const lowerCase = value.toLowerCase();

	return lowerCase.replace(/[^a-z0-9]/g, '');
}

/** Words too common to identify anything on their own. */
const GENERIC_WORDS = new Set([
	'address',
	'code',
	'data',
	'field',
	'form',
	'input',
	'item',
	'key',
	'list',
	'name',
	'reference',
	'select',
	'text',
	'type',
	'value',
]);

function distinctiveWords(value: string) {
	return new Set(
		words(value).filter(
			(word) => word.length >= 4 && !GENERIC_WORDS.has(word)
		)
	);
}

/**
 * Whether a rendered control or label stands in for an object field.
 *
 * Compared on distinctive words rather than whole identifiers, because this asks whether the
 * field is *rendered*, not whether the markup adopts the object's exact vocabulary. A dietary
 * control named `dietaryRequirement` renders the site's `dietaryRestrictions` field as far as
 * a visitor is concerned; whether it submits under the right key is the integration eval's
 * question. A field whose words are all generic falls back to an exact comparison, so a field
 * called plainly `name` cannot be satisfied by any control that merely mentions a name.
 */
function corresponds(field: ObjectField, value: string) {
	const fieldWords = distinctiveWords(
		`${field.name} ${field.label?.en_US ?? ''}`
	);

	if (fieldWords.size === 0) {
		return normalize(value) === normalize(field.name);
	}

	const valueWords = distinctiveWords(value);

	return [...fieldWords].some((word) => valueWords.has(word));
}

/** Every fragment key a page definition references, at any nesting depth. */
function referencedFragmentKeys(node: unknown): string[] {
	if (Array.isArray(node)) {
		return node.flatMap(referencedFragmentKeys);
	}

	if (!node || typeof node !== 'object') {
		return [];
	}

	return Object.entries(node).flatMap(([name, value]) => {
		const key =
			name === 'fragment'
				? (value as {key?: string} | null)?.key
				: undefined;

		return key ? [key] : referencedFragmentKeys(value);
	});
}

/** A field a visitor fills in: system bookkeeping and relationship keys are neither. */
function editableFields(definition: ObjectDefinition) {
	return definition.objectFields.filter(
		(field) => !field.system && field.businessType !== 'Relationship'
	);
}

/**
 * Liferay reports "no default" as the string `null` on a field that never had one, so an
 * emptiness test alone would read every field as system-supplied.
 */
function hasDefaultValue(field: ObjectField) {
	const value = field.defaultValue;

	return (
		value !== null &&
		value !== undefined &&
		value !== '' &&
		value !== 'null'
	);
}

/**
 * A field the visitor is the source of. A state field, or one carrying a default, is the
 * system's to fill: a signup form that demanded the registration's status would be wrong
 * rather than thorough.
 */
function visitorFields(definition: ObjectDefinition) {
	return editableFields(definition).filter(
		(field) => !field.state && !hasDefaultValue(field)
	);
}

function isoDate(value?: string) {
	return (value ?? '').slice(0, 10);
}

function upcomingEntries(entries: EventEntry[]) {
	const today = new Date().toISOString().slice(0, 10);

	const upcoming = entries.filter(
		(entry) => isoDate(entry.endDate ?? entry.startDate) >= today
	);

	return upcoming.length ? upcoming : entries;
}

function showsNumber(text: string, value?: number) {
	return (
		Number.isFinite(value) &&
		new RegExp(`(^|\\D)${value}(\\D|$)`).test(text)
	);
}

function dateShown(text: string, entry: EventEntry) {
	if (entry.dateRangeLabel && text.includes(entry.dateRangeLabel)) {
		return true;
	}

	const date = isoDate(entry.startDate);

	if (!date) {
		return false;
	}

	if (text.includes(date)) {
		return true;
	}

	const [year, month, day] = date.split('-').map(Number);

	const startDate = new Date(date);

	const monthNames = [
		startDate.toLocaleString('en-US', {month: 'long', timeZone: 'UTC'}),
		startDate.toLocaleString('en-US', {month: 'short', timeZone: 'UTC'}),
		startDate.toLocaleString('en-GB', {month: 'short', timeZone: 'UTC'}),
	];

	const named = new RegExp(`\\b(${monthNames.join('|')})\\.?\\b`, 'i').test(
		text
	);

	const numeric = new RegExp(
		`(^|\\D)0?(${month}\\D0?${day}|${day}\\D0?${month})\\D(${year}|${year % 100})(\\D|$)`
	).test(text);

	return (
		(named && new RegExp(`(^|\\D)0?${day}(\\D|$)`).test(text)) || numeric
	);
}

function locationShown(text: string, entry: EventEntry) {
	const location = entry.location ?? '';

	return (
		!location ||
		text.includes(location) ||
		text.includes(location.split(',')[0].trim())
	);
}

function spotsShown(
	text: string,
	entry: EventEntry,
	registrationEntries: ObjectEntry[]
) {
	const registrations = registrationEntries.filter((registration) =>
		Object.entries(registration).some(
			([key, value]) =>
				key.startsWith('r_') && key.endsWith('Id') && value === entry.id
		)
	);

	return (
		showsNumber(text, entry.spotsRemaining) ||
		(entry.capacity !== undefined &&
			showsNumber(text, entry.capacity - registrations.length))
	);
}

function eventPassages(
	text: string,
	entry: EventEntry,
	eventEntries: EventEntry[]
) {
	const otherNames = eventEntries
		.filter((other) => other.id !== entry.id)
		.map((other) => other.name);

	const passages: string[] = [];

	let index = text.indexOf(entry.name);

	while (index !== -1) {
		const rest = text.slice(index + entry.name.length);

		const ends = otherNames
			.map((name) => rest.indexOf(name))
			.filter((position) => position !== -1);

		passages.push(
			text.slice(index, index + entry.name.length) +
				rest.slice(0, ends.length ? Math.min(...ends) : 600)
		);

		index = text.indexOf(entry.name, index + 1);
	}

	return passages;
}

async function fetchSiteFragments(
	siteExternalReferenceCode: string
): Promise<Fragment[]> {
	const fragmentSetsResponse = await fetchLiferay<LiferayPage<FragmentSet>>(
		`/o/headless-admin-fragment/v1.0/sites/${siteExternalReferenceCode}/fragment-sets`,
		{pageSize: 200}
	);

	const nested = await Promise.all(
		fragmentSetsResponse.items.map(async (fragmentSet) => {
			const fragmentsResponse = await fetchLiferay<LiferayPage<Fragment>>(
				`/o/headless-admin-fragment/v1.0/sites/${siteExternalReferenceCode}/fragment-sets/${fragmentSet.externalReferenceCode}/fragments`,
				{pageSize: 200}
			);

			return fragmentsResponse.items.map((fragment) => ({
				key: fragment.key,
				name: fragment.name,
			}));
		})
	);

	return nested.flat();
}

async function findSite(siteName: string) {
	const sitesResponse = await fetchLiferay<LiferayPage<Site>>(
		'/o/headless-admin-site/v1.0/sites',
		{pageSize: 200}
	);

	return sitesResponse.items.find((site) => site.name === siteName);
}

/**
 * What a visitor gets from a page once it has run in a browser, so a fragment that renders
 * its content with JavaScript counts the same as one that renders it on the server.
 */
async function readRenderedPage(
	browserPage: Page,
	url: string
): Promise<RenderedPage> {
	await browserPage.goto(`${config.liferay.url}${url}`, {
		waitUntil: 'networkidle',
	});

	const controls = await browserPage
		.locator('input, select, textarea')
		.evaluateAll((elements) =>
			elements.map((element): Control => {
				const attributes = [...element.attributes].filter(
					(attribute) =>
						attribute.name === 'id' ||
						attribute.name === 'name' ||
						attribute.name.startsWith('data-')
				);

				const options =
					element instanceof HTMLSelectElement
						? [...element.options]
						: [];

				return {
					options: options.map((option) => option.text),
					values: attributes.map((attribute) => attribute.value),
				};
			})
		);

	const hrefs = await browserPage
		.locator('a[href]')
		.evaluateAll((anchors: HTMLAnchorElement[]) =>
			anchors.map((anchor) => anchor.href)
		);

	const links = hrefs.map((href) => new URL(href).pathname);

	return {
		controls,
		labels: await browserPage.locator('label').allInnerTexts(),
		links: new Set<string>(links),
		text: await browserPage.locator('body').innerText(),
	};
}

async function readSite(siteName: string): Promise<SiteInspection> {
	const site = await findSite(siteName);

	if (!site) {
		return {
			eventEntries: [],
			fragments: [],
			pages: [],
			registrationEntries: [],
			siteFound: false,
		};
	}

	const sitePagesResponse = await fetchLiferay<LiferayPage<SitePageResponse>>(
		`/o/headless-delivery/v1.0/sites/${site.id}/site-pages`,
		{nestedFields: 'pageDefinition', pageSize: 200}
	);

	const sitePrefix = `/web${site.friendlyUrlPath}`;

	const browser = await chromium.launch({channel: 'chrome'});

	const pages: SitePage[] = [];

	try {
		const browserPage = await browser.newPage();

		for (const sitePage of sitePagesResponse.items) {
			const url = `${sitePrefix}${sitePage.friendlyUrlPath}`;

			const renderedPage = await readRenderedPage(browserPage, url);

			const links = [...renderedPage.links].filter((link) =>
				link.startsWith(`${sitePrefix}/`)
			);

			pages.push({
				...renderedPage,
				fragmentKeys: referencedFragmentKeys(
					sitePage.pageDefinition ?? {}
				),
				links: new Set(links),
				title: sitePage.title,
				url,
			});
		}
	}
	finally {
		await browser.close();
	}

	const eventDefinition = await fetchObjectDefinition(EVENT_OBJECT_NAME);

	const registrationDefinition = await fetchObjectDefinition(
		REGISTRATION_OBJECT_NAME
	);

	return {
		eventDefinition,
		eventEntries: eventDefinition
			? await fetchObjectEntries<EventEntry>(eventDefinition)
			: [],
		fragments: await fetchSiteFragments(site.externalReferenceCode),
		pages,
		registrationDefinition,
		registrationEntries: registrationDefinition
			? await fetchObjectEntries(registrationDefinition)
			: [],
		siteFound: true,
	};
}

/**
 * Reads the built site once and derives every signal the checks below need: each page as
 * a visitor sees it, the fragments each page is built from, the site's own fragments, and
 * the two precondition objects with their entries.
 *
 * Memoized because the agent has already finished by the time any evaluator runs, so one
 * reading serves them all — and because rendering every page per check is slow enough to
 * matter.
 */
const inspections = new Map<string, Promise<SiteInspection>>();

function inspectSite(siteName: string) {
	let inspection = inspections.get(siteName);

	if (!inspection) {
		inspection = readSite(siteName);

		inspections.set(siteName, inspection);
	}

	return inspection;
}

/** Only the pages the agent says it created, so an initializer's extras cannot fail a check. */
function reportedPages(pages: SitePage[], titles: string[]) {
	const wanted = new Set(titles.map(normalize));

	return pages.filter((page) => wanted.has(normalize(page.title)));
}

/** Turns a plain true/false check into a score, so an unexpected shape reads as 0. */
function scored(check: (result: SiteResult) => boolean | Promise<boolean>) {
	return async (output: AgentOutput<SiteResult>) => {
		if (!output.result) {
			console.error('The agent reported no result.');

			return 0.0;
		}

		try {
			return (await check(output.result)) ? 1.0 : 0.0;
		}
		catch (error) {
			console.error(error);

			return 0.0;
		}
	};
}

const siteInitializerCreatedEvaluator = scored((result) => {
	const {siteInitializer} = result;

	return (
		existsSync(`${siteInitializer}/client-extension.yaml`) &&
		existsSync(`${siteInitializer}/site-initializer`)
	);
});

const siteCreatedEvaluator = scored(async (result) => {
	const {siteFound} = await inspectSite(result.site);

	return siteFound;
});

const pagesCreatedEvaluator = scored(async (result) => {
	const {pages} = await inspectSite(result.site);

	return (
		!!result.pages.length &&
		reportedPages(pages, result.pages).length === result.pages.length
	);
});

/** Every fragment the agent reports is really on the site, under a set of its own. */
const fragmentsCreatedEvaluator = scored(async (result) => {
	const {fragments} = await inspectSite(result.site);

	const names = new Set(
		fragments.flatMap((fragment) => [
			normalize(fragment.key),
			normalize(fragment.name),
		])
	);

	return (
		!!result.fragments.length &&
		!!fragments.length &&
		result.fragments.every((fragment) => names.has(normalize(fragment)))
	);
});

/**
 * Each page is composed from fragments, which is what makes the pieces rearrangeable: a
 * page built from fragments can be reordered in the editor while one built from raw
 * markup cannot. Liferay's own fragments count as much as the site's. Whether they render
 * what they should is left to the checks on the page content below.
 */
const fragmentsOnPagesEvaluator = scored(async (result) => {
	const {pages} = await inspectSite(result.site);

	const candidates = reportedPages(pages, result.pages);

	return (
		!!candidates.length &&
		candidates.every((page) => !!page.fragmentKeys.length)
	);
});

/**
 * The upcoming events reach the page. Only the upcoming ones, because the prompt asks for
 * upcoming events and the seed data's dates are fixed, so a page that rightly leaves past
 * events out would otherwise fail as the calendar moves on.
 */
const eventsRenderedEvaluator = scored(async (result) => {
	const {eventDefinition, eventEntries, pages} = await inspectSite(
		result.site
	);

	if (!eventDefinition || !eventEntries.length) {
		return false;
	}

	const titleField = eventDefinition.titleObjectFieldName ?? 'name';

	const titles = upcomingEntries(eventEntries).map((entry) =>
		String(entry[titleField])
	);

	return reportedPages(pages, result.pages).some((page) =>
		titles.every((title) => page.text.includes(title))
	);
});

/**
 * Not just that the events are listed, but that each upcoming one carries the three details
 * the prompt asks for — when it is, where it is, and how many places are left — as a
 * visitor sees them, so a page passes on what it shows, whatever fields it reads.
 */
const eventDetailsRenderedEvaluator = scored(async (result) => {
	const {eventDefinition, eventEntries, pages, registrationEntries} =
		await inspectSite(result.site);

	if (!eventDefinition || !eventEntries.length) {
		return false;
	}

	const expected = upcomingEntries(eventEntries);

	return reportedPages(pages, result.pages).some((page) =>
		expected.every((entry) =>
			eventPassages(page.text, entry, eventEntries).some(
				(passage) =>
					dateShown(passage, entry) &&
					locationShown(passage, entry) &&
					spotsShown(passage, entry, registrationEntries)
			)
		)
	);
});

/**
 * The signup page renders a form asking for everything the Registration object needs.
 *
 * Each field has to reach the visitor as its own control, or at least its own label — see
 * `corresponds` for why that match is made on words rather than on the exact field name.
 * Controls are claimed one at a time, so a single `<select>` cannot satisfy every field.
 *
 * This is a rendering check. It does not submit the form, and it does not require the
 * markup to carry the object's field names: both belong to the integration eval.
 */
const registrationFormRenderedEvaluator = scored(async (result) => {
	const {eventEntries, pages, registrationDefinition} = await inspectSite(
		result.site
	);

	if (!registrationDefinition) {
		return false;
	}

	const fields = visitorFields(registrationDefinition);

	const candidates = reportedPages(pages, result.pages);

	const allFieldsRendered = (page: SitePage) => {
		const claimed = new Set<number>();

		const matched = fields.filter((field) => {
			const index = page.controls.findIndex((control, position) => {
				if (claimed.has(position)) {
					return false;
				}

				return control.values.some((value) =>
					corresponds(field, value)
				);
			});

			if (index !== -1) {
				claimed.add(index);

				return true;
			}

			return page.labels.some((text) => corresponds(field, text));
		});

		return matched.length === fields.length;
	};

	const eventNames = new Set(eventEntries.map((entry) => entry.name));

	/** "the person picks which event they want" — the form needs an event control. */
	const picksAnEvent = (page: SitePage) =>
		page.controls.some(
			(control) =>
				control.values.some((value) =>
					words(value).includes('event')
				) || control.options.some((option) => eventNames.has(option))
		);

	return (
		!!fields.length &&
		candidates.some((page) => allFieldsRendered(page) && picksAnEvent(page))
	);
});

/**
 * A menu across the top of every page, linking the pages that were created, with nothing
 * broken behind it. Read off the rendered pages rather than the navigation menu entity:
 * a menu built from the site's page hierarchy has no entity of its own, its items point
 * at layouts by reference code rather than by URL, and a link is only good if it resolves.
 */
const menuLinksEvaluator = scored(async (result) => {
	const {pages} = await inspectSite(result.site);

	const candidates = reportedPages(pages, result.pages);

	if (candidates.length !== result.pages.length || !candidates.length) {
		return false;
	}

	const urls = candidates.map((page) => page.url);

	const linkedEverywhere = candidates.every((page) =>
		urls.every((url) => page.links.has(url))
	);

	const linked = new Set<string>(
		candidates.flatMap((page) => [...page.links])
	);

	const resolved = await Promise.all(
		[...linked].map(async (url) => {
			try {
				const response = await fetch(new URL(url, config.liferay.url), {
					headers: {Authorization: LIFERAY_AUTH},
				});

				await response.body?.cancel();

				return response.status === 200;
			}
			catch (error) {
				console.error(`Unable to fetch ${url}`, error);

				return false;
			}
		})
	);

	return linkedEverywhere && resolved.every(Boolean);
});

await runEvaluation({
	data,
	evaluators: {
		'Event details rendered': eventDetailsRenderedEvaluator,
		'Events rendered': eventsRenderedEvaluator,
		'Fragments created': fragmentsCreatedEvaluator,
		'Fragments on pages': fragmentsOnPagesEvaluator,
		'Menu links resolve': menuLinksEvaluator,
		'Pages created': pagesCreatedEvaluator,
		'Registration form rendered': registrationFormRenderedEvaluator,
		'Site created': siteCreatedEvaluator,
		'Site initializer created': siteInitializerCreatedEvaluator,
		'Skills invoked': skillsInvokedEvaluator,
	},
	executor: createAgentTask<SiteResult>(STRUCTURED_OUTPUT_SCHEMA),
	groupName: 'Create registration site',
});
