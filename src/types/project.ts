/** Identity of a project, derived from its `origin` remote. */
export interface ProjectId {
  /** Host name in lower case, with `:port` when the URL names a non-default one. */
  host: string;
  /** Owner path. It may contain `/` for nested groups. */
  owner: string;
  /** Repository name without the `.git` suffix. */
  name: string;
  /** `host/owner/name` in lower case, safe as a relative path on Windows. */
  key: string;
}

/** A project checked out on this computer. */
export interface ProjectContext {
  /** Identity of the project. */
  id: ProjectId;
  /** URL of the `origin` remote, without credentials. */
  remote: string;
  /** Absolute path of the working tree root. */
  root: string;
  /** Commit of `HEAD`. */
  head: string;
  /** Current branch, or `null` on a detached `HEAD`. */
  branch: string | null;
}
