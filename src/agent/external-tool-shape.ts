import type { AgentToolSchema } from './tool-schema.js';
import {
  isExternalGlobalReadTool,
  isExternalReadTool,
  isExternalRealTool,
} from './external-tool-policy.js';

interface ExternalToolAnnotation {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ExternalRegisteredTool extends AgentToolSchema {
  annotations?: ExternalToolAnnotation;
}

const SESSION_ID_PROPERTY = {
  type: 'string',
  description: 'Session id returned by begin_edit_session. All editor tools run against this draft.',
};

const SESSION_ID_OPTIONAL_PROPERTY = {
  type: 'string',
  description: 'Optional session id from begin_edit_session. Omit to read the committed project without acquiring an edit lock; pass an active editSessionId to read or render its uncommitted draft.',
};

const AUTO_COMMIT_PROPERTY = {
  type: 'boolean',
  description: 'Optional single-step shortcut: when true and editSessionId is omitted, runs this edit in a temporary session and immediately commits it (rejected if another session is active or manual approval is enabled).',
};

export const EXTERNAL_SESSION_TOOLS: readonly ExternalRegisteredTool[] = [
  {
    name: 'list_edit_sessions',
    description: 'List edit sessions for the bound project, including recovery metadata for drafts whose MCP owner disconnected. Active sessions always appear first.',
    input_schema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['active', 'drafting', 'awaiting_review', 'applied', 'rejected', 'cancelled', 'stale', 'failed'],
          description: 'Optional status filter ("active" returns only drafting/awaiting_review sessions).',
        },
        includeTerminal: {
          type: 'boolean',
          description: 'Include completed/cancelled/stale/failed historical sessions (default true).',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'Maximum sessions returned (default 50).',
        },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'recover_edit_session',
    description: 'Resume or discard an orphaned edit session. Resume is allowed only when its checkpoint still matches the live project revision.',
    input_schema: {
      type: 'object',
      properties: {
        editSessionId: SESSION_ID_PROPERTY,
        action: { type: 'string', enum: ['resume', 'discard'] },
      },
      required: ['editSessionId', 'action'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'begin_edit_session',
    description: 'Start an isolated OpenChatCut edit draft. Manual mode waits for proposal review; auto mode applies only the staged proposal at review_edit_session. Real-project tools always require separate confirmation.',
    input_schema: {
      type: 'object',
      properties: {
        clientName: { type: 'string', description: 'Display name shown on the review card, such as Codex or Claude.' },
        approvalMode: {
          type: 'string',
          enum: ['manual', 'auto'],
          description: 'manual (default) requires proposal approval in OpenChatCut; auto applies the reviewed draft only and never bypasses real-tool confirmation.',
        },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'get_edit_session',
    description: 'Read session status: drafting/awaiting_review or terminal applied/rejected/cancelled/stale/failed.',
    input_schema: {
      type: 'object',
      properties: { editSessionId: SESSION_ID_PROPERTY },
      required: ['editSessionId'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'review_edit_session',
    description: 'Finish drafting. Manual sessions show a review card; auto sessions immediately apply all staged proposal edits. This does not approve real-project tools.',
    input_schema: {
      type: 'object',
      properties: {
        editSessionId: SESSION_ID_PROPERTY,
        summary: { type: 'string', description: 'Short human-readable summary of the staged edit.' },
      },
      required: ['editSessionId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'discard_edit_session',
    description: 'Cancel a draft or pending review without changing the live OpenChatCut project.',
    input_schema: {
      type: 'object',
      properties: { editSessionId: SESSION_ID_PROPERTY },
      required: ['editSessionId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
];

function withSession(tool: AgentToolSchema, description: string): ExternalRegisteredTool {
  return {
    ...tool,
    description,
    input_schema: {
      ...tool.input_schema,
      properties: { ...tool.input_schema.properties, editSessionId: SESSION_ID_PROPERTY },
      required: [...new Set([...(tool.input_schema.required ?? []), 'editSessionId'])],
    },
  };
}

function withDraftSession(tool: AgentToolSchema, description: string): ExternalRegisteredTool {
  const required = (tool.input_schema.required ?? []).filter((name) => name !== 'editSessionId');
  return {
    ...tool,
    description,
    input_schema: {
      ...tool.input_schema,
      properties: {
        ...tool.input_schema.properties,
        editSessionId: SESSION_ID_PROPERTY,
        autoCommit: AUTO_COMMIT_PROPERTY,
      },
      ...(required.length ? { required } : {}),
    },
  };
}

function withOptionalSession(tool: AgentToolSchema, description: string): ExternalRegisteredTool {
  const required = (tool.input_schema.required ?? []).filter((name) => name !== 'editSessionId');
  return {
    ...tool,
    description,
    input_schema: {
      ...tool.input_schema,
      properties: { ...tool.input_schema.properties, editSessionId: SESSION_ID_OPTIONAL_PROPERTY },
      ...(required.length ? { required } : {}),
    },
  };
}

export function externalGlobalReadSchemas(tools: readonly AgentToolSchema[]): ExternalRegisteredTool[] {
  return tools.filter((tool) => isExternalGlobalReadTool(tool.name)).map((tool) => ({
    ...tool,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }));
}

export function externalDraftSchemas(tools: readonly AgentToolSchema[]): ExternalRegisteredTool[] {
  return tools.map((tool) => {
    const readOnly = isExternalReadTool(tool.name);
    const multiplexesPersistentActions = tool.name === 'manage_design_style';
    const scopeDescription = multiplexesPersistentActions
      ? 'Read and ProjectDoc actions use the edit-session draft; owned-library writes act on live local data and require one-shot OpenChatCut confirmation. Pass editSessionId.'
      : readOnly
        ? 'Reads the committed project without acquiring an edit lock when editSessionId is omitted, or reads the active draft when editSessionId is passed.'
        : 'Edits the edit-session draft; pass editSessionId (or autoCommit=true for a single-step edit).';
    const wrapped = readOnly
      ? withOptionalSession(tool, `${tool.description ?? tool.name} ${scopeDescription}`)
      : multiplexesPersistentActions
        ? withSession(tool, `${tool.description ?? tool.name} ${scopeDescription}`)
        : withDraftSession(tool, `${tool.description ?? tool.name} ${scopeDescription}`);
    return {
      ...wrapped,
      annotations: {
        readOnlyHint: readOnly,
        destructiveHint: multiplexesPersistentActions,
        idempotentHint: readOnly,
        openWorldHint: multiplexesPersistentActions,
      },
    };
  });
}

export function externalRealSchemas(tools: readonly AgentToolSchema[]): ExternalRegisteredTool[] {
  return tools.filter((tool) => isExternalRealTool(tool.name)).map((tool) => ({
    ...withSession(
      tool,
      `${tool.description ?? tool.name} Acts on the live project. Every invocation needs a one-shot OpenChatCut confirmation bound to this session/run, tool, and exact argument digest; changed arguments require a new confirmation. Pass editSessionId.`,
    ),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }));
}
