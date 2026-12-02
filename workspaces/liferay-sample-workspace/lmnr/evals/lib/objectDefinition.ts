/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

import type {ObjectDefinition, ObjectField} from './liferay';

export function editableFields(definition: ObjectDefinition) {
	return definition.objectFields.filter(
		(field) => !field.system && field.businessType !== 'Relationship'
	);
}

export function requiredInputFields(definition: ObjectDefinition) {
	return editableFields(definition).filter(
		(field) => field.required && !field.state && !hasDefaultValue(field)
	);
}

/** Liferay returns the string "null" for a field with no default. */
function hasDefaultValue(field: ObjectField) {
	return !!field.defaultValue && field.defaultValue !== 'null';
}
