/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

import {config} from './config';

const {userEmail, userPassword} = config.liferay;

export const LIFERAY_AUTH = `Basic ${Buffer.from(`${userEmail}:${userPassword}`).toString('base64')}`;

export interface LiferayPage<T> {
	items: T[];
}

export interface ObjectDefinition {
	name: string;
	objectFields: ObjectField[];
	objectRelationships?: ObjectRelationship[];
	restContextPath: string;
	system?: boolean;
	titleObjectFieldName?: string;
}

export interface ObjectEntry {
	id: number;
	[name: string]: unknown;
}

export interface ObjectField {
	businessType: string;
	defaultValue?: string;
	label?: Record<string, string>;
	name: string;
	required?: boolean;
	state?: boolean;
	system?: boolean;
}

export interface ObjectRelationship {
	name: string;
	objectDefinitionName2: string;
	reverse: boolean;
	type: string;
}

export async function fetchLiferay<T>(
	path: string,
	searchParams: Record<string, number | string> = {}
): Promise<T> {
	const url = new URL(path, config.liferay.url);

	for (const [name, value] of Object.entries(searchParams)) {
		url.searchParams.set(name, String(value));
	}

	const response = await fetch(url, {
		headers: {Authorization: LIFERAY_AUTH},
	});

	if (!response.ok) {
		throw new Error(`${response.status} from ${url}`);
	}

	return response.json() as Promise<T>;
}

export async function fetchObjectDefinition(
	name: string
): Promise<ObjectDefinition | undefined> {
	const definitionsResponse = await fetchLiferay<
		LiferayPage<ObjectDefinition>
	>('/o/object-admin/v1.0/object-definitions', {filter: `name eq '${name}'`});

	return definitionsResponse.items[0];
}

export async function fetchObjectEntries<T extends ObjectEntry = ObjectEntry>(
	definition: ObjectDefinition
) {
	const entriesResponse = await fetchLiferay<LiferayPage<T>>(
		definition.restContextPath,
		{pageSize: 200}
	);

	return entriesResponse.items;
}
