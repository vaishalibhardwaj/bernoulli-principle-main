// One look for "view" and "edit" on every list row (1 Dec): an eye for view-only, a pencil for edit, always with the word.
import React from "react";
import { Eye, Pencil } from "lucide-react";

export default function RowAction({ edit, testid }) {
  const Icon = edit ? Pencil : Eye;
  return <span className={"rq-go row-act " + (edit ? "edit" : "view")} data-testid={testid}><Icon size={14} aria-hidden="true" />{edit ? "Edit" : "View"}</span>;
}
