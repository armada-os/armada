declare module "*?raw" {
  const content: string;
  export default content;
}

declare module "*?inline" {
  const url: string;
  export default url;
}
