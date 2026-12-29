/** What a secret found in a graph looks like. */
export type SecretKind =
  | 'private-key'
  | 'aws-access-key'
  | 'github-token'
  | 'gitlab-token'
  | 'slack-token'
  | 'google-api-key'
  | 'anthropic-api-key'
  | 'openai-api-key'
  | 'stripe-key'
  | 'npm-token'
  | 'pypi-token'
  | 'sendgrid-key'
  | 'json-web-token'
  | 'url-credentials'
  | 'assigned-secret';

/** One secret found in the files of a graph. Its value is never part of it. */
export interface SecretFinding {
  /** File of the graph it is in. */
  file: 'graph.json.gz' | 'report.md' | 'meta.json';
  /** What it looks like. */
  kind: SecretKind;
  /** Source file of the project the graph took it from, when the graph names one. */
  source?: string;
  /**
   * Names the place of the finding, to list it under `allow`. Present for the
   * kinds that can be allowed. Nothing of the value goes into it.
   */
  fingerprint?: string;
}

/** What is done with a graph that is not signed by a trusted signer. */
export type SignaturePolicy = 'off' | 'warn' | 'require';

/** The signing settings of the user. A store never holds them. */
export interface SigningConfig {
  /** Absolute path of the SSH key that signs what this computer publishes. */
  key?: string;
  /** Policy for every store, `off` when omitted. */
  policy?: SignaturePolicy;
  /** Policy by `host/owner` of a project, over `policy`. */
  policies?: Record<string, SignaturePolicy>;
  /** Trusted public keys by the name of their signer. */
  signers?: Record<string, string>;
}

/** Stable codes of the problems `verify` reports. */
export type VerifyCode =
  | 'graph.format'
  | 'graph.checksum'
  | 'graph.counts'
  | 'graph.version'
  | 'graph.project'
  | 'signature.missing'
  | 'signature.invalid'
  | 'signature.untrusted'
  | 'signature.replayed'
  | 'signature.unavailable'
  | 'secrets.found';

/** One problem of a published graph. */
export interface VerifyProblem {
  /** Stable code. */
  code: VerifyCode;
  /** What is wrong, without any value taken from a secret. */
  detail: string;
  /** The finding, for `secrets.found`. */
  secret?: SecretFinding;
}

/** What `verify` found out about the graph of one project. */
export interface VerifiedGraph {
  /** Name of the project in the store. */
  project: string;
  /** Branch of the graph, in a store with folders. */
  branch?: string;
  /** Commit of the graph, when it could be read. */
  commit?: string;
  /**
   * Name of the trusted signer, `unchecked` when the signature was not looked at
   * and `none` when there is no trusted signature.
   */
  signer: string;
  /** Everything that is wrong; empty when the graph passed. */
  problems: VerifyProblem[];
}

/** What was noted about the signature of a copy of a graph when it was fetched. */
export interface CopyTrust {
  /** The trusted signer whose signature was verified, and the key it had. */
  verified?: { signer: string; key: string };
  /** The signature policy the store asked for. */
  storePolicy?: SignaturePolicy;
}
