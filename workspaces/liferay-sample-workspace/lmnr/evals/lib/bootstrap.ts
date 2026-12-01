/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

import {config} from './config';

interface ApiKey {
	id: string;
	value: string;
}

interface Project {
	id: string;
}

interface Workspace {
	id: string;
}

async function request<T>(
	token: string,
	method: string,
	path: string,
	body?: object
): Promise<T> {
	const response = await fetch(`${config.laminar.frontendUrl}${path}`, {
		body: body && JSON.stringify(body),
		headers: {
			'Authorization': `Bearer ${token}`,
			'Content-Type': 'application/json',
		},
		method,
	});

	if (!response.ok) {
		throw new Error(`${response.status} from ${method} ${path}`);
	}

	const text = await response.text();

	return text ? JSON.parse(text) : (undefined as T);
}

async function signIn() {
	const response = await fetch(
		`${config.laminar.frontendUrl}/api/auth/sign-in/local-email`,
		{
			body: JSON.stringify({
				email: config.laminar.userEmail,
				name: 'Test',
			}),
			headers: {'Content-Type': 'application/json'},
			method: 'POST',
		}
	);

	const {token} = (await response.json()) as {token: string};

	return token;
}

async function getWorkspaceId(token: string) {
	const workspaces = await request<Workspace[]>(
		token,
		'GET',
		'/api/workspaces'
	);

	if (workspaces.length) {
		return workspaces[0].id;
	}

	const workspace = await request<Workspace>(
		token,
		'POST',
		'/api/workspaces',
		{name: 'Eval Workspace'}
	);

	return workspace.id;
}

async function getProjectId(token: string, workspaceId: string) {
	const projectsPath = `/api/workspaces/${workspaceId}/projects`;

	const projects = await request<Project[]>(token, 'GET', projectsPath);

	if (projects.length) {
		return projects[0].id;
	}

	const project = await request<Project>(token, 'POST', projectsPath, {
		name: 'Eval Project',
	});

	return project.id;
}

async function replaceApiKey(token: string, projectId: string) {
	const apiKeysPath = `/api/projects/${projectId}/api-keys`;

	const apiKeys = await request<ApiKey[]>(token, 'GET', apiKeysPath);

	for (const apiKey of apiKeys) {
		await request(token, 'DELETE', apiKeysPath, {id: apiKey.id});
	}

	const apiKey = await request<ApiKey>(token, 'POST', apiKeysPath, {
		isIngestOnly: false,
		name: 'Eval Project - API Key',
	});

	return apiKey.value;
}

export async function bootstrap() {
	const token = await signIn();

	const workspaceId = await getWorkspaceId(token);

	const projectId = await getProjectId(token, workspaceId);

	const {baseUrl, frontendPort, grpcPort, httpPort} = config.laminar;

	return {
		baseUrl,
		frontendPort,
		grpcPort,
		httpPort,
		projectApiKey: await replaceApiKey(token, projectId),
	};
}
