/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

import * as chrono from 'chrono-node';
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

function normalize(value: string) {
	const lowerCase = value.toLowerCase();

	return lowerCase.replace(/[^a-z0-9]/g, '');
}

const GENERIC_FIELD_LABELS = new Set([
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

function keywords(value: string) {
	return new Set(
		words(value).filter(
			(word) => word.length >= 4 && !GENERIC_FIELD_LABELS.has(word)
		)
	);
}

function isFormTextForObjectField(objectField: ObjectField, formText: string) {
	const objectFieldKeywords = keywords(
		`${objectField.name} ${objectField.label?.en_US ?? ''}`
	);

	if (objectFieldKeywords.size === 0) {
		return normalize(formText) === normalize(objectField.name);
	}

	const formTextKeywords = keywords(formText);

	return [...objectFieldKeywords].some((keyword) =>
		formTextKeywords.has(keyword)
	);
}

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

function editableFields(definition: ObjectDefinition) {
	return definition.objectFields.filter(
		(field) => !field.system && field.businessType !== 'Relationship'
	);
}

/** Liferay returns the string "null" for a field with no default. */
function hasDefaultValue(field: ObjectField) {
	return !!field.defaultValue && field.defaultValue !== 'null';
}

function visitorFields(definition: ObjectDefinition) {
	return editableFields(definition).filter(
		(field) => field.required && !field.state && !hasDefaultValue(field)
	);
}

function upcomingEntries(entries: EventEntry[]) {
	const today = new Date();

	today.setUTCHours(0, 0, 0, 0);

	const upcoming = entries.filter((entry) => {
		const endDate = new Date(entry.endDate ?? entry.startDate ?? '');

		return endDate.getTime() >= today.getTime();
	});

	return upcoming.length ? upcoming : entries;
}

function hasNumber(eventDetails: string, value: number) {
	const numberStrings: string[] = eventDetails.match(/\d+/g) ?? [];

	return numberStrings.includes(String(value));
}

function hasDate(eventDetails: string, entry: EventEntry) {
	if (entry.dateRangeLabel && eventDetails.includes(entry.dateRangeLabel)) {
		return true;
	}

	const startDate = new Date(entry.startDate ?? '');

	if (Number.isNaN(startDate.getTime())) {
		return false;
	}

	const parsedDates = [
		...chrono.en.parse(eventDetails),
		...chrono.en.GB.parse(eventDetails),
	];

	return parsedDates.some(
		({start}) =>
			start.get('day') === startDate.getUTCDate() &&
			start.get('month') === startDate.getUTCMonth() + 1 &&
			(!start.isCertain('year') ||
				start.get('year') === startDate.getUTCFullYear())
	);
}

function hasLocation(eventDetails: string, entry: EventEntry) {
	if (!entry.location) {
		return false;
	}

	const city = entry.location.split(',')[0];

	return eventDetails.includes(city);
}

function isRelatedTo(objectEntry: ObjectEntry, relatedEntry: ObjectEntry) {
	return Object.entries(objectEntry).some(
		([key, value]) =>
			key.startsWith('r_') &&
			key.endsWith('Id') &&
			value === relatedEntry.id
	);
}

function hasSpots(
	eventDetails: string,
	entry: EventEntry,
	registrationEntries: ObjectEntry[]
) {
	if (entry.spotsRemaining && hasNumber(eventDetails, entry.spotsRemaining)) {
		return true;
	}

	if (!entry.capacity) {
		return false;
	}

	const eventRegistrations = registrationEntries.filter((registrationEntry) =>
		isRelatedTo(registrationEntry, entry)
	);

	return hasNumber(eventDetails, entry.capacity - eventRegistrations.length);
}

function eventDetailSnippets(
	pageText: string,
	entry: EventEntry,
	eventEntries: EventEntry[]
) {
	const otherEventNames = eventEntries
		.filter((other) => other.id !== entry.id)
		.map((other) => other.name);

	const snippets: string[] = [];

	let index = pageText.indexOf(entry.name);

	while (index !== -1) {
		const rest = pageText.slice(index + entry.name.length);

		const ends = otherEventNames
			.map((name) => rest.indexOf(name))
			.filter((position) => position !== -1);

		snippets.push(
			pageText.slice(index, index + entry.name.length) +
				rest.slice(0, ends.length ? Math.min(...ends) : 600)
		);

		index = pageText.indexOf(entry.name, index + 1);
	}

	return snippets;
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

	const eventDefinition = await fetchObjectDefinition('Event');

	const registrationDefinition = await fetchObjectDefinition('Registration');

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

/** Memoized, since rendering every page once per evaluator is slow. */
const inspections = new Map<string, Promise<SiteInspection>>();

function inspectSite(siteName: string) {
	let inspection = inspections.get(siteName);

	if (!inspection) {
		inspection = readSite(siteName);

		inspections.set(siteName, inspection);
	}

	return inspection;
}

function reportedPages(pages: SitePage[], titles: string[]) {
	const wanted = new Set(titles.map(normalize));

	return pages.filter((page) => wanted.has(normalize(page.title)));
}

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

const fragmentsOnPagesEvaluator = scored(async (result) => {
	const {pages} = await inspectSite(result.site);

	const candidates = reportedPages(pages, result.pages);

	return (
		!!candidates.length &&
		candidates.every((page) => !!page.fragmentKeys.length)
	);
});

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

const eventDetailsRenderedEvaluator = scored(async (result) => {
	const {eventDefinition, eventEntries, pages, registrationEntries} =
		await inspectSite(result.site);

	if (!eventDefinition || !eventEntries.length) {
		return false;
	}

	const expected = upcomingEntries(eventEntries);

	return reportedPages(pages, result.pages).some((page) =>
		expected.every((entry) =>
			eventDetailSnippets(page.text, entry, eventEntries).some(
				(eventDetails) =>
					hasDate(eventDetails, entry) &&
					hasLocation(eventDetails, entry) &&
					hasSpots(eventDetails, entry, registrationEntries)
			)
		)
	);
});

const registrationFormRenderedEvaluator = scored(async (result) => {
	const {eventEntries, pages, registrationDefinition} = await inspectSite(
		result.site
	);

	if (!registrationDefinition) {
		return false;
	}

	const fields = visitorFields(registrationDefinition);

	const candidates = reportedPages(pages, result.pages);

	const hasAllFields = (page: SitePage) => {
		const claimed = new Set<number>();

		const matched = fields.filter((field) => {
			const index = page.controls.findIndex((control, position) => {
				if (claimed.has(position)) {
					return false;
				}

				return control.values.some((value) =>
					isFormTextForObjectField(field, value)
				);
			});

			if (index !== -1) {
				claimed.add(index);

				return true;
			}

			return page.labels.some((text) =>
				isFormTextForObjectField(field, text)
			);
		});

		return matched.length === fields.length;
	};

	const eventNames = new Set(eventEntries.map((entry) => entry.name));

	const hasEventPicker = (page: SitePage) =>
		page.controls.some(
			(control) =>
				control.values.some((value) =>
					words(value).includes('event')
				) || control.options.some((option) => eventNames.has(option))
		);

	return (
		!!fields.length &&
		candidates.some((page) => hasAllFields(page) && hasEventPicker(page))
	);
});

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
