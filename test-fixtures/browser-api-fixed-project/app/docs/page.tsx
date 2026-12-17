// Fixed / not a finding: a Server Component whose "document" is its own variable,
// and whose only window use is a typeof guard.
async function getDoc() {
  return { title: "Getting started" };
}

export default async function DocsPage() {
  const document = await getDoc();
  const isBrowser = typeof window !== "undefined";
  return <h1>{document.title} {String(isBrowser)}</h1>;
}
