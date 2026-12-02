/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

import * as chrono from 'chrono-node';

export function hasDate(text: string, dateString?: string) {
	if (!dateString) {
		return false;
	}

	const date = new Date(dateString);

	const parsedDates = [...chrono.en.parse(text), ...chrono.en.GB.parse(text)];

	return parsedDates.some(
		({start}) =>
			start.get('day') === date.getUTCDate() &&
			start.get('month') === date.getUTCMonth() + 1 &&
			(!start.isCertain('year') ||
				start.get('year') === date.getUTCFullYear())
	);
}

export function hasNumber(text: string, value: number) {
	const numberStrings: string[] = text.match(/\d+/g) ?? [];

	return numberStrings.includes(String(value));
}

export function hasText(text: string, value?: string) {
	if (!value) {
		return false;
	}

	return text.includes(value);
}

export function keywords(text: string) {
	const genericFieldLabels = new Set([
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

	return new Set(
		toLowerCaseWords(text).filter(
			(word) => word.length >= 4 && !genericFieldLabels.has(word)
		)
	);
}

export function normalize(value: string) {
	const lowerCase = value.toLowerCase();

	return lowerCase.replace(/[^a-z0-9]/g, '');
}

/** Words in an identifier, however cased or separated: `dietaryRestrictions` -> dietary, restrictions. */
export function toLowerCaseWords(value: string) {
	const matched = value.match(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])|[0-9]+/g) ?? [];

	return matched.map((word) => word.toLowerCase());
}
