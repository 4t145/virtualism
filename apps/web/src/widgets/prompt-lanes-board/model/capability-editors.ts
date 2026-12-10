import {
  type CapabilityConfigValue,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  type StateContractDef,
} from '@virtualism/shared';

export type CapabilityTriState = 'inherit' | 'enable' | 'disable';

export function readCapabilityTriState(
  capabilities: Readonly<Record<string, CapabilityConfigValue | null>> | undefined,
  capId: string,
): CapabilityTriState {
  if (capabilities === undefined || !Object.hasOwn(capabilities, capId)) {
    return 'inherit';
  }
  const value = capabilities[capId];
  if (value === false || value === null) {
    return 'disable';
  }
  return 'enable';
}

/**
 * Strips `visibility: 'secret'` fields recursively for accurate Lane 2 public `<current_state>` preview.
 */
export function filterPublicWorldState(
  worldState: Readonly<JsonObject>,
  stateContract?: Readonly<StateContractDef>,
): JsonObject {
  if (stateContract === undefined) {
    return worldState;
  }
  const filterByFields = (
    obj: Readonly<JsonObject>,
    fields: Readonly<Record<string, StateContractDef['fields'][string]>>,
  ): JsonObject => {
    const out: Record<string, JsonValue> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (!Object.hasOwn(obj, key)) {
        continue;
      }
      const schema = fields[key];
      if (schema?.visibility === 'secret') {
        continue;
      }
      if (schema?.kind === 'object' && isPlainObject(val)) {
        const parsedObj = jsonObjectSchema.safeParse(val);
        out[key] = parsedObj.success ? filterByFields(parsedObj.data, schema.properties) : val;
      } else {
        out[key] = val;
      }
    }
    return out;
  };
  return filterByFields(worldState, stateContract.fields);
}
