// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2022-2026 Dyne.org foundation <foundation@dyne.org>.
//
// Inbox message kinds sent by the GUI and their payloads. They used to live in
// pages/notification.tsx; senders (proposals, project creation) import them here.

export enum ProposalType {
  HARDWARE_IMPROVEMENT = "Hardware Improvement",
  SOFTWARE_IMPROVEMENT = "Software Improvement",
  DOCUMENTATION_IMPROVEMENT = "Documentation Improvement",
  OTHER = "Other",
}

export enum MessageSubject {
  CONTRIBUTION_REQUEST = "contributionRequest",
  CONTRIBUTION_ACCEPTED = "contributionAccepted",
  CONTRIBUTION_REJECTED = "contributionRejected",
  ADDED_AS_CONTRIBUTOR = "addedAsContributor",
  PROJECT_CITED = "Project cited",
}

// CONTRIBUTION_* and PROJECT_CITED. For PROJECT_CITED, proposalID holds the id
// of the project that included the receiver's one (there is no proposal).
export interface ProposalNotification {
  proposalID: string;
  text?: string;
  type?: ProposalType;
  originalResourceName: string;
  originalResourceID: string;
  proposerName: string;
  ownerName?: string;
}

export interface AddedAsContributorNotification {
  projectOwnerId: string;
  text: string;
  resourceName: string;
  resourceID: string;
  ownerName?: string;
  projectOwnerName?: string;
}
