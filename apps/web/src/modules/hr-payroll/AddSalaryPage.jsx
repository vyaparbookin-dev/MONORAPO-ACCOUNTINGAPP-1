import React, { useState } from "react";
import api from "../../services/api";
import Loader from "../../components/Loader";
import { syncQueue } from "@repo/shared";

const AddScreen = () => {
  const [employee, setEmployee] = useState("");
  const [amount, setAmount] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    const payload = { employeeName: employee, employee, amount: Number(amount) };
    try {
      await api.post("/api/salary", payload);
      alert("Salary added successfully");
      setEmployee("");
      setAmount("");
    } catch (error) {
      if (error?.isOfflineError || error?.isNetworkFailure || !navigator.onLine) {
        await syncQueue.enqueue({ method: "POST", url: "/api/salary", data: payload, forceQueue: true });
        alert("📶 ऑफ़लाइन: सैलरी रिकॉर्ड लोकल सेव हो गया है और इंटरनेट आने पर सिंक हो जाएगा!");
        setEmployee("");
        setAmount("");
      } else {
        console.error("Error adding salary:", error);
        alert("Failed to add salary");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="salary-add-page">
      {loading && <Loader />}
      <form onSubmit={handleSubmit}>
        <div>
          <label>Employee Name:</label>
          <input
            type="text"
            value={employee}
            onChange={(e) => setEmployee(e.target.value)}
            required
          />
        </div>
        <div>
          <label>Amount:</label>
          <input
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </div>
        <button type="submit">Add Salary</button>
      </form>
    </div>
  );
};

export default AddScreen