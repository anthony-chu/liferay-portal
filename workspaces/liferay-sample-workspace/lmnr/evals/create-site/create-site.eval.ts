/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

import {existsSync} from 'node:fs';

import {createAgentTask} from '../lib/agentTask';
import {config} from '../lib/config';
import {
	type SitePage,
	getCuratedSiteSnapshot,
} from '../lib/curatedSiteSnapshot';
import {scoreResult, skillsInvokedEvaluator} from '../lib/evaluators';
import {
	LIFERAY_AUTH,
	type ObjectEntry,
	type ObjectField,
	fetchObjectDefinition,
	fetchObjectEntries,
} from '../lib/liferay';
import {requiredInputFields} from '../lib/objectDefinition';
import {runEvaluation} from '../lib/runEvaluation';
import {
	hasDate,
	hasNumber,
	hasText,
	keywords,
	normalize,
	toLowerCaseWords,
} from '../lib/string';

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

interface EventEntry extends ObjectEntry {
	capacity?: number;
	dateRangeLabel?: string;
	endDate?: string;
	location?: string;
	name: string;
	spotsRemaining?: number;
	startDate?: string;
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

function upcomingEntries(entries: EventEntry[]) {
	const today = new Date();

	today.setUTCHours(0, 0, 0, 0);

	const upcoming = entries.filter((entry) => {
		const endDate = new Date(entry.endDate ?? entry.startDate ?? '');

		return endDate.getTime() >= today.getTime();
	});

	return upcoming.length ? upcoming : entries;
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

async function fetchEventObjects() {
	const eventDefinition = await fetchObjectDefinition('Event');

	const registrationDefinition = await fetchObjectDefinition('Registration');

	return {
		eventDefinition,
		eventEntries: eventDefinition
			? await fetchObjectEntries<EventEntry>(eventDefinition)
			: [],
		registrationDefinition,
		registrationEntries: registrationDefinition
			? await fetchObjectEntries(registrationDefinition)
			: [],
	};
}

function reportedPages(pages: SitePage[], titles: string[]) {
	const wanted = new Set(titles.map(normalize));

	return pages.filter((page) => wanted.has(normalize(page.title)));
}

const siteInitializerCreatedEvaluator = scoreResult<SiteResult>((result) => {
	const {siteInitializer} = result;

	return (
		existsSync(`${siteInitializer}/client-extension.yaml`) &&
		existsSync(`${siteInitializer}/site-initializer`)
	);
});

const siteCreatedEvaluator = scoreResult<SiteResult>(async (result) => {
	const {siteFound} = await getCuratedSiteSnapshot(result.site);

	return siteFound;
});

const pagesCreatedEvaluator = scoreResult<SiteResult>(async (result) => {
	const {pages} = await getCuratedSiteSnapshot(result.site);

	return (
		!!result.pages.length &&
		reportedPages(pages, result.pages).length === result.pages.length
	);
});

const fragmentsCreatedEvaluator = scoreResult<SiteResult>(async (result) => {
	const {fragments} = await getCuratedSiteSnapshot(result.site);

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

const fragmentsOnPagesEvaluator = scoreResult<SiteResult>(async (result) => {
	const {pages} = await getCuratedSiteSnapshot(result.site);

	const candidates = reportedPages(pages, result.pages);

	return (
		!!candidates.length &&
		candidates.every((page) => !!page.fragmentKeys.length)
	);
});

const eventsRenderedEvaluator = scoreResult<SiteResult>(async (result) => {
	const {pages} = await getCuratedSiteSnapshot(result.site);

	const {eventDefinition, eventEntries} = await fetchEventObjects();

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

const eventDetailsRenderedEvaluator = scoreResult<SiteResult>(
	async (result) => {
		const {pages} = await getCuratedSiteSnapshot(result.site);

		const {eventDefinition, eventEntries, registrationEntries} =
			await fetchEventObjects();

		if (!eventDefinition || !eventEntries.length) {
			return false;
		}

		const expected = upcomingEntries(eventEntries);

		return reportedPages(pages, result.pages).some((page) =>
			expected.every((entry) => {
				const city = entry.location?.split(',')[0];

				return eventDetailSnippets(page.text, entry, eventEntries).some(
					(eventDetails) =>
						(hasText(eventDetails, entry.dateRangeLabel) ||
							hasDate(eventDetails, entry.startDate)) &&
						hasText(eventDetails, city) &&
						hasSpots(eventDetails, entry, registrationEntries)
				);
			})
		);
	}
);

const registrationFormRenderedEvaluator = scoreResult<SiteResult>(
	async (result) => {
		const {pages} = await getCuratedSiteSnapshot(result.site);

		const {eventEntries, registrationDefinition} =
			await fetchEventObjects();

		if (!registrationDefinition) {
			return false;
		}

		const fields = requiredInputFields(registrationDefinition);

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
						toLowerCaseWords(value).includes('event')
					) ||
					control.options.some((option) => eventNames.has(option))
			);

		return (
			!!fields.length &&
			candidates.some(
				(page) => hasAllFields(page) && hasEventPicker(page)
			)
		);
	}
);

const menuLinksEvaluator = scoreResult<SiteResult>(async (result) => {
	const {pages} = await getCuratedSiteSnapshot(result.site);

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
