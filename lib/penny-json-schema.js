function pointerGet(root, pointer = '') {
  if (pointer === '#') return root;
  if (!pointer.startsWith('#/')) return null;
  return pointer.slice(2).split('/').reduce((value, token) => {
    if (value == null) return null;
    const key = token.replace(/~1/g, '/').replace(/~0/g, '~');
    return value[key];
  }, root);
}

function valueType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function validateJsonSchema(schema, value, { rootSchema = schema, path = '$', errors = [] } = {}) {
  if (schema === true) return { valid: errors.length === 0, errors };
  if (schema === false) {
    errors.push({ path, keyword: 'falseSchema', message: 'value is not allowed' });
    return { valid: false, errors };
  }
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    errors.push({ path, keyword: 'schema', message: 'schema must be an object or boolean' });
    return { valid: false, errors };
  }

  if (schema.$ref) {
    const referenced = pointerGet(rootSchema, schema.$ref);
    if (!referenced) errors.push({ path, keyword: '$ref', message: `unresolved reference ${schema.$ref}` });
    else validateJsonSchema(referenced, value, { rootSchema, path, errors });
    return { valid: errors.length === 0, errors };
  }

  if (Array.isArray(schema.allOf)) {
    for (const child of schema.allOf) validateJsonSchema(child, value, { rootSchema, path, errors });
  }
  if (Array.isArray(schema.anyOf)) {
    const branches = schema.anyOf.map((child) => validateJsonSchema(child, value, { rootSchema, path, errors: [] }));
    if (!branches.some((branch) => branch.valid)) errors.push({ path, keyword: 'anyOf', message: 'value matches no allowed schema' });
  }
  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.filter((child) => validateJsonSchema(child, value, { rootSchema, path, errors: [] }).valid).length;
    if (matches !== 1) errors.push({ path, keyword: 'oneOf', message: `value matches ${matches} schemas instead of exactly one` });
  }

  if (Object.prototype.hasOwnProperty.call(schema, 'const') && !Object.is(value, schema.const)) {
    errors.push({ path, keyword: 'const', message: `value must equal ${JSON.stringify(schema.const)}` });
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => Object.is(item, value))) {
    errors.push({ path, keyword: 'enum', message: 'value is not in the allowed set' });
  }

  const actualType = valueType(value);
  if (schema.type) {
    const expected = Array.isArray(schema.type) ? schema.type : [schema.type];
    const typeMatches = expected.some((type) => type === actualType || (type === 'number' && actualType === 'integer'));
    if (!typeMatches) {
      errors.push({ path, keyword: 'type', message: `expected ${expected.join('|')}, received ${actualType}` });
      return { valid: false, errors };
    }
  }

  if (typeof value === 'string') {
    if (Number.isInteger(schema.minLength) && value.length < schema.minLength) errors.push({ path, keyword: 'minLength', message: 'string is too short' });
    if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength) errors.push({ path, keyword: 'maxLength', message: 'string is too long' });
    if (schema.pattern && !(new RegExp(schema.pattern).test(value))) errors.push({ path, keyword: 'pattern', message: 'string does not match pattern' });
  }

  if (typeof value === 'number') {
    if (Number.isFinite(schema.minimum) && value < schema.minimum) errors.push({ path, keyword: 'minimum', message: 'number is below minimum' });
    if (Number.isFinite(schema.maximum) && value > schema.maximum) errors.push({ path, keyword: 'maximum', message: 'number is above maximum' });
  }

  if (Array.isArray(value)) {
    if (Number.isInteger(schema.minItems) && value.length < schema.minItems) errors.push({ path, keyword: 'minItems', message: 'array has too few items' });
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) errors.push({ path, keyword: 'maxItems', message: 'array has too many items' });
    if (schema.uniqueItems === true) {
      const serialized = value.map((item) => JSON.stringify(item));
      if (new Set(serialized).size !== serialized.length) errors.push({ path, keyword: 'uniqueItems', message: 'array items must be unique' });
    }
    if (schema.items) value.forEach((item, index) => validateJsonSchema(schema.items, item, { rootSchema, path: `${path}[${index}]`, errors }));
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push({ path: `${path}.${key}`, keyword: 'required', message: 'required property is missing' });
    }
    for (const [key, item] of Object.entries(value)) {
      if (Object.prototype.hasOwnProperty.call(properties, key)) {
        validateJsonSchema(properties[key], item, { rootSchema, path: `${path}.${key}`, errors });
      } else if (schema.additionalProperties === false) {
        errors.push({ path: `${path}.${key}`, keyword: 'additionalProperties', message: 'property is not allowed' });
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        validateJsonSchema(schema.additionalProperties, item, { rootSchema, path: `${path}.${key}`, errors });
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

module.exports = {
  validateJsonSchema,
};
