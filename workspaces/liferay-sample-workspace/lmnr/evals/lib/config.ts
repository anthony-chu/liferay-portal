/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

const laminarBaseUrl = process.env.LAMINAR_BASE_URL || 'http://localhost';

const laminarFrontendPort = Number(process.env.LAMINAR_FRONTEND_PORT || '9667');

export const config = {
	laminar: {
		baseUrl: laminarBaseUrl,
		frontendPort: laminarFrontendPort,
		frontendUrl: `${laminarBaseUrl}:${laminarFrontendPort}`,
		grpcPort: Number(process.env.LAMINAR_GRPC_PORT || '9001'),
		httpPort: Number(process.env.LAMINAR_HTTP_PORT || '9000'),
		userEmail: process.env.LAMINAR_USER_EMAIL || 'test@liferay.com',
	},
	liferay: {
		url: process.env.PORTAL_URL || 'http://localhost:8080',
		userEmail: process.env.LIFERAY_USER_EMAIL || 'test@liferay.com',
		userPassword: process.env.LIFERAY_USER_PASSWORD || 'test',
	},
};
