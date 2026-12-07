import React, { useEffect, useState } from "react";
import api from "../../services/api";
import Loader from "../../components/Loader";
import { useCompany } from "../../contexts/CompanyContext";

const SalaryList = () => {
  const { selectedCompany } = useCompany() || {};
  const [salaries, setSalaries] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchSalaries();
  }, [selectedCompany?._id, selectedCompany?.id]);

  const fetchSalaries = async () => {
    try {
      const response = await api.get("/api/salary");
      const list = Array.isArray(response?.salaries)
        ? response.salaries
        : Array.isArray(response?.data)
          ? response.data
          : Array.isArray(response)
            ? response
            : [];
      setSalaries(list);
    } catch (error) {
      console.error("Error fetching salaries:", error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="salary-list-page">
      {loading ? (
        <Loader />
      ) : salaries.length === 0 ? (
        <p>No salary records found.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Employee</th>
              <th>Amount</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            {salaries.map((s) => (
              <tr key={s._id}>
                <td>{s.employeeName || s.employee}</td>
                <td>{s.amount}</td>
                <td>{new Date(s.date).toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};

export default SalaryList;
