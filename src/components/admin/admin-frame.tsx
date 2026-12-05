/**
 * AdminFrame: the PageFrame every Nexa admin page uses.
 *
 *   Nexa admin › Section › Page            [status] [actions]
 *   ribbon: the section's views, or a record's tabs
 *   eyebrow / title / description / properties
 *
 * Server-safe. A record page passes `tabs` (hrefs with ?tab=) and the one
 * that is current, since the ribbon can't tell tabs apart by path alone.
 */

import * as React from "react";

import { PageFrame, PageTitle } from "@/components/shell/page-frame";
import type { Crumb } from "@/components/shell/page-header";
import { RibbonNav } from "@/components/shell/ribbon";

import { ADMIN_SECTIONS, type AdminSectionKey } from "./routes";

export function AdminFrame({
  section,
  crumbs = [],
  title,
  eyebrow,
  description,
  properties,
  status,
  actions,
  tabs,
  currentTab,
  type = "list",
  children,
}: {
  section: AdminSectionKey | null;
  /** Crumbs after the section's, ending with this page. */
  crumbs?: Crumb[];
  title: React.ReactNode;
  eyebrow?: React.ReactNode;
  description?: React.ReactNode;
  properties?: React.ReactNode;
  status?: React.ReactNode;
  actions?: React.ReactNode;
  tabs?: { label: string; href: string }[];
  currentTab?: string;
  type?: "list" | "record";
  children: React.ReactNode;
}) {
  const s = section ? ADMIN_SECTIONS.find((x) => x.key === section) ?? null : null;
  const breadcrumb: Crumb[] = [
    { label: "Nexa admin", href: "/dashboard" },
    ...(s ? [crumbs.length ? { label: s.label, href: s.links[0].href } : { label: s.label }] : []),
    ...crumbs,
  ];
  const ribbon = tabs ? (
    <RibbonNav label="Record" links={tabs} current={currentTab} />
  ) : s && s.links.length > 1 ? (
    <RibbonNav label={s.label} links={s.links} />
  ) : null;
  return (
    <PageFrame type={type} width="full" breadcrumb={breadcrumb} status={status} actions={actions} secondary={ribbon} helpHref={null}>
      <PageTitle eyebrow={eyebrow} title={title} description={description} properties={properties} />
      {children}
    </PageFrame>
  );
}
