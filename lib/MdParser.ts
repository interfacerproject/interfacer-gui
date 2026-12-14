// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2022-2023 Dyne.org foundation <foundation@dyne.org>.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as
// published by the Free Software Foundation, either version 3 of the
// License, or (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

import MarkdownIt from "markdown-it";

// Renders text written by other users into pages that hold the signing key.
// Raw HTML stays off: it is escaped and shown as text (F14).
const MdParser = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: true,
});

// Links and images: relative paths, http(s), mailto and inline raster images
// only. markdown-it's own check is a blocklist; this one is an allowlist.
const SCHEME = /^([a-z][a-z0-9+.-]*):/;
MdParser.validateLink = (url: string): boolean => {
  const value = url.trim().toLowerCase();
  const scheme = SCHEME.exec(value)?.[1];
  if (!scheme) return true;
  if (scheme === "http" || scheme === "https" || scheme === "mailto") return true;
  return /^data:image\/(gif|png|jpeg|webp);/.test(value);
};

export default MdParser;
