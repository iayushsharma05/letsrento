import { Outlet } from "react-router-dom";
import Navbar from "../navbar/Navbar";
import LocationAiFab from "../LocationAiFab";

const MainLayout = ({ children }) => {
  return (
    <>
      <Navbar />
      {children || <Outlet />}
      <LocationAiFab />
    </>
  );
};

export default MainLayout;
