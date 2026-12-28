import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import RootLayout from "./layout";
import HomePage from "./page";

function renderCover(): string {
  return renderToStaticMarkup(
    <RootLayout>
      <HomePage />
    </RootLayout>,
  );
}

describe("portada mínima", () => {
  it("renderiza una estructura semántica accesible en español", () => {
    const markup = renderCover();

    expect(markup).toContain('<html lang="es"');
    expect(markup).toContain("<header");
    expect(markup).toContain("<main");
    expect(markup).toContain("<footer");
    expect(markup.match(/<h1\b/g)).toHaveLength(1);
    expect(markup).toContain("Brief a Tickets Técnicos");
    expect(markup).toContain("Estado del proyecto");
  });

  it("no depende de recursos externos ni implementa el flujo de demo", () => {
    const markup = renderCover();

    expect(markup).not.toMatch(/https?:\/\//);
    expect(markup).not.toContain("<img");
    expect(markup).not.toContain("<script");
    expect(markup).not.toContain("<form");
    expect(markup).not.toContain("<input");
    expect(markup).not.toContain("<textarea");
    expect(markup).not.toContain("<button");
  });
});
