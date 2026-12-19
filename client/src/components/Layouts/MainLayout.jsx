import { Outlet } from "react-router-dom";
import Navbar from "../navbar/Navbar";

const MainLayout = ({ children }) => {
  return (
    <>
      <Navbar />
      {children || <Outlet />}
    </>
  );
};

export default MainLayout;
