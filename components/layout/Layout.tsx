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

import classNames from "classnames";
import Topbar from "components/partials/topbar/Topbar";
import { useTranslation } from "next-i18next";
import React, { ReactNode } from "react";
import { useAuth } from "../../hooks/useAuth";
import Footer from "../Footer";

type layoutProps = {
  children: ReactNode;
  bottomPadding?: "none" | "lg";
};

const Layout: React.FunctionComponent<layoutProps> = (layoutProps: layoutProps) => {
  const { bottomPadding = "lg" } = layoutProps;
  const { authenticated, loading, offline } = useAuth();
  const { t } = useTranslation("common");

  const calcBottomPadding = classNames({
    "pb-0": bottomPadding === "none",
    "pb-20": bottomPadding === "lg",
  });

  // Show layout shell immediately for unauthenticated users;
  // for authenticated users, wait until loading finishes.
  if (authenticated && loading) return null;

  return (
    <div className="flex flex-col min-h-screen">
      <Topbar />
      {offline && (
        <p role="status" className="m-0 px-4 py-2 text-center text-sm bg-yellow-100 text-yellow-900">
          {t("We can't reach Interfacer right now. You are still signed in: retrying…")}
        </p>
      )}
      <div className={`max-w-full flex-grow ${calcBottomPadding}`}>{layoutProps?.children}</div>
      <Footer />
    </div>
  );
};

export default Layout;
