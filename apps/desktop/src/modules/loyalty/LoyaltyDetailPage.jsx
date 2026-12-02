import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import api from "../../services/api";
import Loader from "../../components/Loader";

const LoyaltyDetailPage = ({ membershipId }) => {
  const { id } = useParams();
  const finalId = membershipId || id;
  const [loyaltyDetails, setLoyaltyDetails] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (finalId) {
      fetchLoyaltyDetails(finalId);
    }
  }, [finalId]);

  const fetchLoyaltyDetails = async (id) => {
    try {
      setLoading(true);
      const response = await api.get(`/api/membership/${id}`);
      const item = response?.membership || (response?.data && !Array.isArray(response.data) ? response.data : null);
      setLoyaltyDetails(Array.isArray(response?.data) ? response.data : [item].filter(Boolean));
    } catch (error) {
      console.error("Failed to fetch loyalty details", error);
      setLoyaltyDetails([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="loyalty-detail-page">
      {loading ? (
        <Loader />
      ) : (
        <table>
          <thead>
            <tr>
              <th>Member Name</th>
              <th>Phone</th>
              <th>Points</th>
              <th>Tier / Type</th>
            </tr>
          </thead>
          <tbody>
            {loyaltyDetails.map((detail) => (
              <tr key={detail._id}>
                <td>{detail.name || detail.memberName || detail.customerName}</td>
                <td>{detail.phone || "-"}</td>
                <td>{detail.points ?? detail.pointsEarned ?? 0}</td>
                <td>{detail.tier || detail.type || "Silver"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};

export default LoyaltyDetailPage;