/** Reads the small XML files that say what a book is (DODO-FMT-05). */
import { XMLParser } from "fast-xml-parser";

export type XmlNode = { [name: string]: XmlNode | XmlNode[] | string | undefined };

export const MAX_XML_BYTES = 8 * 1024 * 1024;

export const XML_OPTIONS = {
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
};
const xml = new XMLParser(XML_OPTIONS);

export const list = (value: XmlNode[string]): Array<XmlNode | string> => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
/** The elements named `name` in `node`; an element with text alone counts as one without attributes. */
export const children = (node: XmlNode | undefined, name: string): XmlNode[] =>
  list(node?.[name]).map((child) => (typeof child === "string" ? { "#text": child } : child));
export const child = (node: XmlNode | undefined, name: string) => children(node, name)[0];
export const attribute = (node: XmlNode | undefined, name: string): string => {
  const value = node?.[`@${name}`];
  return typeof value === "string" ? value.trim() : "";
};
export const textOf = (node: XmlNode | undefined): string => {
  const value = node?.["#text"];
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
};

export const decodeXml = (bytes: Uint8Array): string => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
};

/** Throws for a file that is no XML. */
export const parseXml = (bytes: Uint8Array, parser = xml): XmlNode => parser.parse(decodeXml(bytes)) as XmlNode;
