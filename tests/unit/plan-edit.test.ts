import { describe, expect, it } from "vitest";
import { checkPlanEdit, type PlanRow } from "@/server/domain/subscription/plan-edit";

const plans: PlanRow[] = [
  { id: "s", name: "Starter", maxVehicles: 10, pricePaise: 500_00, isActive: true },
  { id: "g", name: "Growth", maxVehicles: 25, pricePaise: 1000_00, isActive: true },
  { id: "p", name: "Pro", maxVehicles: 50, pricePaise: 2000_00, isActive: true },
];
const edit = (id: string | null, change: Partial<PlanRow>) => {
  const base = plans.find((p) => p.id === id) ?? { name: "Max", maxVehicles: 100, pricePaise: 3500_00, isActive: true };
  return checkPlanEdit(plans, id, { name: base.name, maxVehicles: base.maxVehicles, pricePaise: base.pricePaise, isActive: base.isActive, ...change });
};

describe("admin plan edits (D-18, OQ-1, D-51)", () => {
  it("prices can change and limits can go up; a new tier can be added", () => {
    expect(edit("s", { pricePaise: 600_00 })).toBeNull();
    expect(edit("g", { maxVehicles: 30 })).toBeNull();
    expect(edit(null, {})).toBeNull();
  });

  it("a vehicle limit never goes down: shops on the plan may already use it", () => {
    expect(edit("g", { maxVehicles: 20 })).toMatch(/can only go up/);
  });

  it("names are required and unique; prices and limits must be sensible whole numbers", () => {
    expect(edit("s", { name: " " })).toMatch(/name/);
    expect(edit("s", { name: "growth" })).toMatch(/already/);
    expect(edit(null, { name: "Pro" })).toMatch(/already/);
    expect(edit("s", { pricePaise: 50 })).toMatch(/Price/);
    expect(edit("s", { maxVehicles: 0 })).toMatch(/Vehicles/);
    expect(edit("s", { maxVehicles: 10.5 })).toMatch(/Vehicles/);
  });

  it("the largest plan stays on sale (it sets the trial's limit); smaller ones can go off", () => {
    expect(edit("p", { isActive: false })).toMatch(/largest plan/);
    expect(edit("s", { isActive: false })).toBeNull();
    const withBigger = [...plans, { id: "m", name: "Max", maxVehicles: 100, pricePaise: 3500_00, isActive: true }];
    expect(checkPlanEdit(withBigger, "p", { ...plans[2], isActive: false })).toBeNull();
  });

  it("at least one plan stays on sale", () => {
    const one = [{ ...plans[0] }];
    expect(checkPlanEdit(one, "s", { ...one[0], isActive: false })).toMatch(/at least one/);
  });
});
