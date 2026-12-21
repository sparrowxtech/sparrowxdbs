import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ShieldSocDashboardView } from "@/components/shield/ShieldSocDashboardView";
import type { AppUser } from "@/lib/supabase";

const TEST_USER: AppUser = {
  id: "USR-TOUR-01",
  email: "pilot@sparrowx.net",
  fullName: "Cockpit Pilot",
  password: "",
  admin: "no",
  tenantId: null,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderCockpit() {
  return render(
    <ShieldSocDashboardView
      activeUser={TEST_USER}
      tenants={[]}
      incidents={[]}
      assets={[]}
      onIncidentsUpdated={vi.fn()}
      onResolveIncident={vi.fn()}
      onToggleAssetIsolation={vi.fn()}
      onBackToClientArea={vi.fn()}
      onSignOut={vi.fn()}
    />,
  );
}

describe("SparrowX Shield — Focused Web Security Dashboard & Quick Tour", () => {
  it("opens the 5-step Quick Tour, navigates Next/Previous/Escape, and updates station spotlights", () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    renderCockpit();

    // Closed by default
    expect(screen.queryByRole("dialog")).toBeNull();

    // Launch via single primary Quick Tour CTA
    fireEvent.click(screen.getByRole("button", { name: /Quick Tour/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/Step 1 of 5/i)).toBeInTheDocument();
    expect(screen.getByText("Security Posture Overview")).toBeInTheDocument();

    // Advance to Step 2 and verify spotlight moves to Live WAF Radar & Attack Triage
    fireEvent.click(screen.getByRole("button", { name: /^Next$/i }));
    expect(screen.getByText(/Step 2 of 5/i)).toBeInTheDocument();
    expect(screen.getByText("Live WAF Radar & Attack Triage")).toBeInTheDocument();
    expect(screen.getByText(/TOUR FOCUS · STEP 2\/5/i)).toBeInTheDocument();

    // Step back with Previous button
    fireEvent.click(screen.getByRole("button", { name: /Previous/i }));
    expect(screen.getByText(/Step 1 of 5/i)).toBeInTheDocument();

    // Close via Escape key
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("toggles concise '? How it helps' practical tips on individual stations", () => {
    renderCockpit();

    expect(screen.queryByText("Protects")).toBeNull();

    const tipButtons = screen.getAllByRole("button", { name: /\? How it helps/i });
    expect(tipButtons.length).toBe(5);

    fireEvent.click(tipButtons[0]!);
    expect(screen.getByText("Protects")).toBeInTheDocument();
    expect(screen.getByText("Recommended step")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Hide tip/i }));
    expect(screen.queryByText("Protects")).toBeNull();
  });

  it("renders the 4 essential security pillars without DEFCON/quick-jump clutter and updates radar PoP nodes", () => {
    renderCockpit();

    expect(screen.queryByText(/DEFCON/i)).toBeNull();
    expect(screen.queryByRole("navigation", { name: /Cockpit Station Quick Jump/i })).toBeNull();
    const pillars = within(screen.getByLabelText("Essential web security pillars"));
    expect(pillars.getByRole("button", { name: /Edge WAF/i })).toBeInTheDocument();
    expect(pillars.getByRole("button", { name: /DNS & SSL/i })).toBeInTheDocument();
    expect(pillars.getByRole("button", { name: /AI & API Shield/i })).toBeInTheDocument();
    expect(pillars.getByRole("button", { name: /Proxy & Alerts/i })).toBeInTheDocument();

    const readout = screen.getByTestId("radar-selected-node");
    expect(readout).toHaveTextContent(/Mumbai Anycast/i);

    fireEvent.click(screen.getByRole("button", { name: "MAA-POP" }));
    expect(readout).toHaveTextContent(/Chennai Edge/i);

    fireEvent.click(screen.getByRole("button", { name: "SIN-EDGE" }));
    expect(readout).toHaveTextContent(/Singapore Core/i);
  });
});
