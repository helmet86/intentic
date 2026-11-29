import { providerTraits } from "@intentic/sandbox-contract/models/providers/provider-traits";
import type { AgentHarness, AgentProvider } from "@intentic/sandbox-contract/schemas/agent";
import {
    canSendEffort,
    capabilitiesOf,
    type CatalogOption,
    effortAllowed,
    endpointIdOf,
    EFFORT_TIERS,
    loopOf,
} from "@intentic/sandbox-contract/models/agent-catalog";
import { NATIVE_PROVIDERS, type NativeProvider } from "@intentic/sandbox-contract/models/provider-specs";
import { keyedBeside, providerDefaultModel, providerModels } from "./providerCatalog";
import { t } from "@intentic/ui/i18n";

// Which reasoning tiers a model offers, and what a pick runs at: a scale is a property of the model, not the provider
// (Kimi K2.7 stops at 'high', K3 at 'max'). Read at every use (composer segments, ComposerSelection.effort) rather than
// written back, so a smaller model never ratchets the pick down.

// Each tier's name in the reader's language, read at every use (a table of strings built at import would keep the
// language it was born in). A tier this build has never heard of keeps its own id.
const EFFORT_LABELS: Record<string, () => string> = {
    minimal: () => t(`chat.effortScale.minimal`),
    low: () => t(`chat.effortScale.low`),
    medium: () => t(`chat.effortScale.medium`),
    high: () => t(`chat.effortScale.high`),
    xhigh: () => t(`chat.effortScale.xhigh`),
    max: () => t(`chat.effortScale.max`),
    ultra: () => t(`chat.effortScale.ultra`),
};

// Default floor tiers, deliberately without 'max' (a provider must claim it); Claude's is the exception.
const STATIC_EFFORTS: readonly string[] = [`low`, `medium`, `high`, `xhigh`];
const CLAUDE_EFFORTS: readonly string[] = [...STATIC_EFFORTS, `max`];
const floorFor = (provider: AgentProvider): readonly string[] => (providerTraits(provider)?.effortScale === `anthropic` ? CLAUDE_EFFORTS : STATIC_EFFORTS);

// The sign-in whose ladder a provider's models climb: a native provider's own, and for a vendor's API key the sign-in it
// is sold beside, since the key reaches the same models (an Anthropic key runs Claude's, so it climbs Claude's ladder,
// Max and the thinking-off rule included). Undefined for anything else: an ACP agent owns its reasoning settings, and a
// gateway's or a local server's models say nothing about what they take.
const ladderOwner = (provider: AgentProvider): NativeProvider | undefined =>
    NATIVE_PROVIDERS.find((native) => native === provider) ?? keyedBeside(provider);

// An installed ACP agent owns its reasoning settings: drawn no scale, so no pick names an effort for it, and only one a
// turn names itself (a spawn's) reaches its `thought_level` option. Otherwise a pick made on another model, never shown
// here, would set it.
export const ownsReasoning = (provider: AgentProvider, harness: AgentHarness): boolean => capabilitiesOf(provider, harness).runtime === `acp`;

const rowFor = (provider: AgentProvider, modelId: string | undefined) =>
    (providerModels.value[provider] ?? []).find((option) => option.value === (modelId || providerDefaultModel.value[provider]));

export const endpointReasoningOf = (provider: AgentProvider, modelId: string | undefined) =>
    endpointIdOf(provider) === undefined ? undefined : rowFor(provider, modelId)?.endpointReasoning;

export const endpointEffortModeOf = (provider: AgentProvider, modelId: string | undefined) => {
    const row = rowFor(provider, modelId);
    const mode = endpointReasoningOf(provider, modelId)?.effortMode;
    return mode === `omit` || (row?.efforts?.length ?? 0) > 0 ? mode : undefined;
};

export const endpointReasoningLimited = (provider: AgentProvider, modelId: string | undefined, harness: AgentHarness): boolean =>
    endpointReasoningOf(provider, modelId) !== undefined && loopOf(provider, harness) === `claude-code`;

const labelFor = (value: string): string => (Object.hasOwn(EFFORT_LABELS, value) ? EFFORT_LABELS[value]!() : value);

// The tiers a catalog publishes for one model, when it publishes any.
const publishedEfforts = (provider: AgentProvider, modelId: string | undefined): readonly string[] | undefined => {
    const efforts = (providerModels.value[provider] ?? []).find((option) => option.value === modelId)?.efforts;
    return efforts !== undefined && efforts.length > 0 ? efforts : undefined;
};

// Reasoning levels for a provider+model: live catalog tiers when reported, else the floor. A key's model reads its own
// endpoint's catalog first, then the same model's row on the sign-in it sits beside, then that sign-in's floor.
// `thinking` undefined is a third state (unpinned, not off); empty for an ACP agent and for an endpoint no vendor owns.
export const effortsFor = (provider: AgentProvider, modelId: string | undefined, thinking: boolean | undefined): CatalogOption[] => {
    const effortMode = endpointEffortModeOf(provider, modelId);
    if (effortMode !== undefined) {
        const declared = effortMode === `omit` ? [] : (rowFor(provider, modelId)?.efforts ?? []);
        return declared.map((value) => ({ label: labelFor(value), value }));
    }
    const owner = ladderOwner(provider);
    if (owner === undefined) {
        return [];
    }
    const scale = publishedEfforts(provider, modelId) ?? publishedEfforts(owner, modelId) ?? floorFor(owner);
    return scale.filter((value) => effortAllowed(value, owner, thinking)).map((value) => ({ label: labelFor(value), value }));
};

// The explicit default is an unset pin. An empty declared ladder still offers the reset in /effort.
export const effortChoicesFor = (
    provider: AgentProvider,
    modelId: string | undefined,
    thinking: boolean | undefined,
    resetWhenEmpty = false,
    harness?: AgentHarness,
): CatalogOption[] => {
    const offered = effortsFor(provider, modelId, thinking);
    const loop = harness === undefined ? undefined : loopOf(provider, harness);
    const levels =
        endpointIdOf(provider) !== undefined && loop === `claude-code` ? offered.filter(({ value }) => canSendEffort(loop, value)) : offered;
    return endpointEffortModeOf(provider, modelId) === undefined || (levels.length === 0 && !resetWhenEmpty)
        ? levels
        : [{ label: t(`chat.effortScale.default`), value: `` }, ...levels];
};

// The tier a selection actually runs at: the pick itself if offered, else the strongest weaker tier the model has (or
// its weakest). An off-scale effort lights no segment and sends a tier the runtime never accepted.
export const clampEffort = (effort: string, provider: AgentProvider, modelId: string | undefined, thinking: boolean | undefined): string => {
    const effortMode = endpointEffortModeOf(provider, modelId);
    if (effortMode !== undefined) {
        return effortMode === `omit` ? `` : effort;
    }
    const offered = effortsFor(provider, modelId, thinking).map((option) => option.value);
    if (offered.length === 0 || offered.includes(effort)) {
        return effort;
    }
    const wanted = EFFORT_TIERS.indexOf(effort);
    const ranked = offered.toSorted((left, right) => EFFORT_TIERS.indexOf(left) - EFFORT_TIERS.indexOf(right));
    return ranked.findLast((value) => EFFORT_TIERS.indexOf(value) <= wanted) ?? ranked[0]!;
};

// How a lit rung is filled, one shade per step, the weakest at half the brand and the strongest near all of it: the
// composer's meter and every picture of a tier (a child's run, EffortRungs) light the same ladder the same way.
export const effortRungFill = (index: number, rungs: number): string =>
    `color-mix(in oklab, var(--color-primary-500) ${50 + (index / Math.max(1, rungs - 1)) * 45}%, transparent)`;

// Label for the tier a selection runs at: clamp first, then name the rung. Undefined for a pick with no tier pinned.
// Shared since the settings row, every run button, and the extension API all name the same fact.
export const effortLabelOf = (
    effort: string | undefined,
    provider: AgentProvider,
    modelId: string | undefined,
    thinking: boolean | undefined,
): string | undefined => {
    if (effort === undefined || effort === ``) {
        return undefined;
    }
    const running = clampEffort(effort, provider, modelId, thinking);
    return effortsFor(provider, modelId, thinking).find((option) => option.value === running)?.label ?? running;
};

// Where a selection's tier sits on its model's ladder, by the same clamp as its label: the rung the composer's meter
// lights, from 0, and how many it draws. Undefined for a pick with no tier, and for a provider with no ladder.
export const effortRungOf = (
    effort: string | undefined,
    provider: AgentProvider,
    modelId: string | undefined,
    thinking: boolean | undefined,
): { readonly rung: number; readonly rungs: number } | undefined => {
    if (effort === undefined || effort === ``) {
        return undefined;
    }
    const ladder = effortsFor(provider, modelId, thinking);
    const rung = ladder.findIndex((option) => option.value === clampEffort(effort, provider, modelId, thinking));
    return rung === -1 ? undefined : { rung, rungs: ladder.length };
};
