/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

import {type Page, chromium} from 'playwright';

import {config} from './config';
import {type LiferayPage, fetchLiferay} from './liferay';

export interface CuratedSiteSnapshot {
	fragments: Fragment[];
	pages: SitePage[];
	siteFound: boolean;
}

export interface SitePage extends RenderedPage {
	fragmentKeys: string[];
	title: string;
	url: string;
}

interface Control {
	options: string[];
	values: string[];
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

interface SitePageResponse {
	friendlyUrlPath: string;
	pageDefinition?: unknown;
	title: string;
}

/** Memoized, since rendering every page once per evaluator is slow. */
const curatedSiteSnapshots = new Map<string, CuratedSiteSnapshot>();

export async function getCuratedSiteSnapshot(siteName: string) {
	let curatedSiteSnapshot = curatedSiteSnapshots.get(siteName);

	if (!curatedSiteSnapshot) {
		curatedSiteSnapshot = await takeCuratedSiteSnapshot(siteName);

		curatedSiteSnapshots.set(siteName, curatedSiteSnapshot);
	}

	return curatedSiteSnapshot;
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

async function takeCuratedSiteSnapshot(
	siteName: string
): Promise<CuratedSiteSnapshot> {
	const site = await findSite(siteName);

	if (!site) {
		return {fragments: [], pages: [], siteFound: false};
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

	return {
		fragments: await fetchSiteFragments(site.externalReferenceCode),
		pages,
		siteFound: true,
	};
}
