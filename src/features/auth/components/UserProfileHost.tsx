import React from "react";
import { UserProfileModal } from "./UserProfileModal";
import { MissingPinWarningModal } from "./MissingPinWarningModal";

export const UserProfileHost: React.FC = () => {
  return (
    <>
      <UserProfileModal />
      <MissingPinWarningModal />
    </>
  );
};
