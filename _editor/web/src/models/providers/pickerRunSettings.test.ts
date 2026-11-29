import { ref } from "vue";
import { providerModels } from "./providerCatalog";
import { carryPinKnobs, defaultPinRunSettings, honoredPinKnobs, pinKnobSummary, usePickerRunSettings } from "./pickerRunSettings";

test("defaultPinRunSettings offers effort and thinking only where the runtime honors them", () => {
    expect(defaultPinRunSettings(`claude`, `native`)).toEqual({ effort: `xhigh`, thinking: true });
    expect(defaultPinRunSettings(`codex`, `native`)).toEqual({ effort: `xhigh` });
    // OpenCode carries an effort tier as a model variant; only Claude takes a thinking switch.
    expect(defaultPinRunSettings(`gemini`, `native`)).toEqual({ effort: `xhigh` });
});

test("carryPinKnobs keeps effort across effort-capable providers, Google included, and drops what a loop cannot take", () => {
    expect(carryPinKnobs({ provider: `codex`, model: `gpt-5.6`, effort: `high` }, `claude`, `native`)).toEqual({ effort: `high` });
    expect(carryPinKnobs({ provider: `claude`, model: `claude-haiku-4-5`, effort: `high`, thinking: false }, `gemini`, `native`)).toEqual({ effort: `high` });
});

// An installed ACP agent's runtime forwards an effort a turn names (a spawn's), but the agent owns its reasoning settings
// and the picker draws it no scale: a pin naming one would set its depth where nobody can see or change it.
test("a pin on an installed ACP agent names no effort: none by default, none carried, none kept", () => {
    expect(defaultPinRunSettings(`qwen-code`, `native`)).toEqual({});
    expect(carryPinKnobs({ provider: `claude`, model: `claude-opus-5-5`, effort: `high` }, `qwen-code`, `native`)).toEqual({});
    expect(honoredPinKnobs({ provider: `qwen-code`, model: `qwen4-max`, effort: `xhigh` })).toEqual({ provider: `qwen-code`, model: `qwen4-max` });
    expect(pinKnobSummary({ provider: `qwen-code`, model: `qwen4-max`, effort: `xhigh` })).toBeUndefined();
});

test("honoredPinKnobs and pinKnobSummary omit the knob Google cannot run, and keep the one it can", () => {
    const pin = { provider: `gemini` as const, model: `gemini-3-flash-lite`, effort: `xhigh`, thinking: true };
    expect(honoredPinKnobs(pin)).toEqual({ provider: `gemini`, model: `gemini-3-flash-lite`, effort: `xhigh` });
    expect(pinKnobSummary(pin)).toBe(`X-High`);
});

test("pinKnobSummary names the model's default effort for a pin that stores none, where the model takes one", () => {
    expect(pinKnobSummary({ provider: `claude`, model: `claude-opus-5-5` })).toBe(`default effort`);
    expect(pinKnobSummary({ provider: `codex`, model: `gpt-5.6`, effort: `high` })).toBe(`High`);
    expect(pinKnobSummary({ provider: `gemini`, model: `gemini-3-flash-lite` })).toBe(`default effort`);
    // A loop that takes no effort at all says nothing about one.
    expect(pinKnobSummary({ provider: `devin`, model: `swe-1-6` })).toBeUndefined();
});

test("pinKnobSummary names a loop other than the provider's default, and never the default", () => {
    expect(pinKnobSummary({ provider: `codex`, model: `gpt-5.6`, effort: `high`, harness: `claude-code` })).toBe(`High · Claude Code`);
    expect(pinKnobSummary({ provider: `codex`, model: `gpt-5.6`, effort: `high`, harness: `codex` })).toBe(`High`);
    expect(pinKnobSummary({ provider: `claude`, model: `claude-opus-5-5`, harness: `claude-code` })).toBe(`default effort`);
});

test("the picker and model pin share the declared endpoint scale and OpenCode thinking control", () => {
    const previous = providerModels.value;
    const provider = `endpoint/lab`;
    const model = `qwen`;
    providerModels.value = {
        ...previous,
        [provider]: [
            {
                value: model,
                label: `Qwen`,
                efforts: [`minimal`, `none`, `deep`, `high`],
                endpointReasoning: { effortMode: `inherit`, thinking: `off` },
            },
        ],
    };
    try {
        const picker = usePickerRunSettings(ref(provider), ref(model), ref(`opencode`), ref(undefined), ref(undefined));
        expect(picker.efforts.value).toEqual([
            { value: ``, label: `Default` },
            { value: `minimal`, label: `Minimal` },
            { value: `none`, label: `none` },
            { value: `deep`, label: `deep` },
            { value: `high`, label: `High` },
        ]);
        expect(picker.level.value).toBe(``);
        expect(picker.thinkingOffered.value).toBe(true);
        expect(picker.thinkingOn.value).toBe(false);
        expect(picker.reasoningLimited.value).toBe(false);
        const claude = usePickerRunSettings(ref(provider), ref(model), ref(`claude-code`), ref(undefined), ref(undefined));
        expect(claude.efforts.value.map(({ value }) => value)).toEqual([``, `high`]);
        expect(claude.thinkingOffered.value).toBe(false);
        expect(claude.reasoningLimited.value).toBe(true);
        const pin = { provider, model, harness: `opencode`, effort: `deep`, thinking: true } as const;
        expect(honoredPinKnobs(pin)).toEqual(pin);
        expect(defaultPinRunSettings(provider, `opencode`, model)).toEqual({});
        expect(honoredPinKnobs({ ...pin, harness: `claude-code` })).toEqual({ provider, model, harness: `claude-code`, effort: `deep` });
    } finally {
        providerModels.value = previous;
    }
});
