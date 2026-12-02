/**
 * SPDX-FileCopyrightText: (c) 2000 Liferay, Inc. https://liferay.com
 * SPDX-License-Identifier: LGPL-2.1-or-later OR LicenseRef-Liferay-DXP-EULA-2.0.0-2023-06
 */

import type {ModelUsage} from '@anthropic-ai/claude-agent-sdk';

import type {AgentOutput} from './agentTask';

export interface SkillsTarget {
	skillsInvoked: string[];
}

type TokenCount =
	| 'cacheCreationInputTokens'
	| 'cacheReadInputTokens'
	| 'inputTokens'
	| 'outputTokens';

function sumUsage(modelUsage: Record<string, ModelUsage>, key: TokenCount) {
	return Object.values(modelUsage).reduce(
		(total, usage) => total + usage[key],
		0
	);
}

export function runMetricsEvaluator({
	costUsd,
	durationMs,
	modelUsage,
	numTurns,
}: AgentOutput<unknown>) {
	return {
		'Cache creation tokens': sumUsage(
			modelUsage,
			'cacheCreationInputTokens'
		),
		'Cache read tokens': sumUsage(modelUsage, 'cacheReadInputTokens'),
		'Cost USD': costUsd,
		'Duration seconds': durationMs / 1000,
		'Input tokens': sumUsage(modelUsage, 'inputTokens'),
		'Output tokens': sumUsage(modelUsage, 'outputTokens'),
		'Steps taken': numTurns,
	};
}

export function scoreResult<R>(
	check: (result: R) => boolean | Promise<boolean>
) {
	return async (output: AgentOutput<R>) => {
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

export function skillsInvokedEvaluator(
	output: AgentOutput<unknown>,
	target?: SkillsTarget
) {
	const actualSkillsInvoked = new Set(output.skillsInvoked);

	const expectedSkillsInvoked = target?.skillsInvoked ?? [];

	return expectedSkillsInvoked.every((skill) =>
		actualSkillsInvoked.has(skill)
	)
		? 1.0
		: 0.0;
}
