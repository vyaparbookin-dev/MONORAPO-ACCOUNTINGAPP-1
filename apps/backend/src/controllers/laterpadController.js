import Laterpad from "../model/laterpad.js";

export const addLaterpad = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }
    const laterpad = new Laterpad({ ...req.body, companyId: req.companyId });
    await laterpad.save();
    res.status(201).json({ success: true, laterpad });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const listLaterpads = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }
    const laterpads = await Laterpad.find({ companyId: req.companyId }).sort({ date: -1 });
    res.json({ success: true, laterpads });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const deleteLaterpad = async (req, res) => {
  try {
    if (!req.companyId) {
      return res.status(400).json({ success: false, message: "Company ID is missing" });
    }
    const deleted = await Laterpad.findOneAndDelete({ _id: req.params.id, companyId: req.companyId });
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Note not found" });
    }
    res.json({ success: true, message: "Note deleted" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};