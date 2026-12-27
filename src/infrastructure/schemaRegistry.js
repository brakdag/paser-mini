import SchemaValidator from "../shared/schemaValidator.js";
import TOOL_DEFINITIONS from "./toolDefinitions.js";

/** Validates the arguments of every bundled tool. */
const validator = new SchemaValidator();
Object.entries(TOOL_DEFINITIONS).forEach(([toolName, { schema, aliases }]) => {
  validator.registerSchema(toolName, schema, aliases);
});

export default validator;
