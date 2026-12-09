declare module '*.css' {}

declare module '*.ftl' {
  const resource: string;
  export default resource;
}
